import { afterEach, describe, expect, it, vi } from "vitest";
import { bill, meterDay } from "./meter";
import { callAI } from "./provider";
import { ApiError } from "../errors";

const {reserve, record} = vi.hoisted(() => ({reserve:vi.fn(),record:vi.fn()}));
vi.mock("./meter", async original => ({ ...await original<typeof import("./meter")>(), reserveAttempt: reserve }));
vi.mock("../system-config", () => ({aiConfig:async()=>({baseUrl:"https://model.test",enabled:true,apiKey:"test",model:"normal",visionModel:"image",fallbackModel:"text-spare",fallbackVision:"image-spare",timeout:5})}));
afterEach(()=>{ vi.unstubAllGlobals(); vi.resetAllMocks(); });
describe("model reliability",()=>{
  it("bills only complete token and price data",()=>{
    const prices = {inputPrice: 2,outputPrice:10};
    expect(bill({prompt_tokens:500,completion_tokens:100},prices).estimated).toBeCloseTo(0.002);
    expect(bill(undefined,prices).metered).toBe(0);
    expect(bill({prompt_tokens:500,completion_tokens:100},{}).priced).toBe(0);
    expect(meterDay(Date.parse("2026-12-12T16:00:00Z"))).toBe("2026-12-13");
  });
  it.each([[false, "text-spare"], [true, "image-spare"]] as const)("keeps modality on transient failure %s",async(vision,spare)=>{
    record.mockResolvedValue(undefined); reserve.mockResolvedValue(record);
    const mock = vi.fn().mockResolvedValueOnce(new Response("", {status:503})).mockResolvedValueOnce(Response.json({choices:[{message:{content:"ok"}}]}));
    vi.stubGlobal("fetch",mock);
    expect((await callAI([{role:"user",content:vision?[]:"hi"}],{service:true})).model).toBe(spare);
    expect(reserve).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(1);
  });
  it("does not retry authentication or quota failures",async()=>{
    reserve.mockResolvedValue(record);
    const mock=vi.fn().mockResolvedValue(new Response("",{status:401})); vi.stubGlobal("fetch",mock);
    await expect(callAI([],{service:true})).rejects.toMatchObject({status:502});
    reserve.mockRejectedValue(new ApiError(429,"quota"));
    await expect(callAI([],{service:true})).rejects.toMatchObject({status:429});
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
