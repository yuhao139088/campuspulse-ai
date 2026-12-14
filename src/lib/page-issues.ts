export const issues = {
  0: ["连接中断", "请检查网络连接，恢复后再试。", "Connection lost", "Check your connection and try again."],
  400: ["链接格式有误", "请检查地址是否完整，或从首页重新打开。", "Invalid request", "Check the address or start again from home."],
  401: ["请重新登录", "登录状态已失效，请重新登录后继续。", "Sign in again", "Your session has expired. Sign in to continue."],
  403: ["暂无访问权限", "请确认账号和工作空间是否正确，或联系空间管理员申请权限。", "Access denied", "Check your account and workspace, or ask the workspace owner for access."],
  404: ["找不到这个页面", "地址可能有误，或你要查看的内容已被移动或删除。", "Page not found", "Check the address. The page may have moved or been removed."],
  405: ["无法这样访问", "请从网站内的对应入口重新打开。", "Method not allowed", "Use the matching action inside the site."],
  408: ["请求超时", "服务器没有及时收到完整请求，请检查网络后重试。", "Request timed out", "Check your network and try again."],
  409: ["内容已发生变化", "请先保留本地修改，再重新获取最新内容。", "Content changed", "Keep a copy of your changes before reloading."],
  410: ["分享链接已失效", "链接可能不完整、已过期或已被撤销。请联系分享人获取新链接。", "Share link unavailable", "The link may be incomplete, expired or revoked. Ask the sender for a new link."],
  413: ["文件太大", "请缩小文件或分批上传。", "File too large", "Reduce the file size or upload in smaller batches."],
  422: ["内容无法处理", "请检查填写内容和文件格式。", "Invalid content", "Check the input and file format."],
  429: ["请求过于频繁", "请稍等片刻再试，避免连续刷新。", "Too many requests", "Wait a little before trying again."],
  500: ["页面遇到了问题", "请重试。如果问题持续，请把出现问题的时间和页面告诉管理员。", "Something went wrong", "Try again. If the problem continues, tell an administrator when and where it happened."],
  502: ["暂时无法连接服务", "上游服务没有正常响应，请稍后重试。", "Bad gateway", "A service did not respond correctly. Try again shortly."],
  503: ["服务暂时不可用", "服务可能正在维护或繁忙，请稍后重试。", "Service unavailable", "The service may be busy or under maintenance. Try again shortly."],
  504: ["服务响应超时", "当前操作耗时过长，请稍后重新加载。", "Gateway timeout", "The service took too long to respond. Try again shortly."],
} as const;

export type Issue = keyof typeof issues;
export function issueCode(status: number): Issue {
  return Object.hasOwn(issues, status) ? status as Issue : status >= 500 ? 500 : 400;
}
