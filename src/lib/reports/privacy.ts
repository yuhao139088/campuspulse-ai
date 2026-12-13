import { createHash } from "node:crypto";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

// A plain-text snapshot. Never include report JSON, tool traces or link destinations.
export function publicText(markdown: string) {
  return markdown.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")
    .replace(/^## (?:核验来源|Evidence|检索到的参考资料|Retrieved references|复盘问题|Review question)\s*$[\s\S]*?(?=^## |(?![\s\S]))/gm, "")
    .replace(/^.*(?:学号|姓名|手机号?|电话|邮箱|身份证|证件|联系[人方]|住址|密码|密钥|微信|\b(?:name|student[ _-]?id|phone|mobile|address|password|token|api[ _-]?key)\b).*$/gim, "[…]")
    .replace(/(?:\[\d+\]\(\/datasets\/[^)\n]+\)(?:, )?)+/g, "[…]")
    .replace(/!?\[([^\[\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/(?:https?:\/\/|\/(?:api|datasets|analysis|reports)[/?])\S+/gi, "[…]")
    .replace(/[^\s<>]+/g, word => word.includes("@") ? "[…]" : word)
    .replace(/\+?\d(?:[ ()-]?\d){6,}X?/gi, digits => /^\d{4}-\d{2}-\d{2}$/.test(digits) ? digits : "[…]")
    .replace(/[A-Za-z0-9_-]{24,}/g, "[…]")
    .replace(/\n{3,}/g, "\n\n").trim();
}
