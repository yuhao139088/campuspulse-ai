import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReportMarkdown } from "./report-markdown";

it("shows shared report structure without requests or active links", () => {
  const markdown = "# Summary\n\n| Count |\n| --- |\n| **42** |\n\n- [Source](/datasets/a)\n- ![image](https://example.test)\n\n<script>unsafe()</script>";
  const html = renderToStaticMarkup(<ReportMarkdown markdown={markdown}/>);
  expect(html).toContain("<h1>Summary</h1>");
  expect(html).toContain("<table>");
  expect(html).toContain("<strong>42</strong>");
  expect(html).toContain("<li>");
  expect(html).not.toMatch(/<a |<img|<script|unsafe|datasets|example.test/);
});
