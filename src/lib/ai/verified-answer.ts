// Numerical claims are rendered from typed tool results. Model prose remains qualitative.
export function qualitativeAnalysis(value: string) {
  const quantitative = /\p{N}|[零〇一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]+(?:点[零〇一二三四五六七八九]+|\s*(?:人次|人|个|元|条|行|次|份|倍|成|月|年|日|场|分|\s|[。；，！、：]|$))|百分之|千分之|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|percent|half|quarter|dozen)\b/iu;
  return value.split("\n").filter((line) => !quantitative.test(line.normalize("NFKC"))).join("\n").trim();
}

const sensitiveColumn = /姓名|手机|电话|邮箱|邮件地址|学号|工号|证件|身份证|住址|家庭地址|联系(?:人|方式)|账号|密码|(?:^|[^a-z])(?:id|name|email|phone|mobile|address|password|token|student[ _-]?id|student[ _-]?number)(?:$|[^a-z])/i;
export function modelColumns(columns: string[]) {
  return columns.filter((column) => column.length <= 80 && !sensitiveColumn.test(column.normalize("NFKC")));
}

export function boundedToolOutput(value: unknown, budget = 2400) {
  const json = JSON.stringify(value, (key, item) => key === "rowNumbers" ? undefined : item);
  if (json.length <= budget) return json;
  return JSON.stringify({ truncated: true, preview: json.slice(0, Math.floor(budget / 2)) });
}
