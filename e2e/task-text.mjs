/** 模拟模型按正文响应，保留没有用户正文的独立通知。 */
export const taskText = (text) => text
  .replace(/^<tenon-event kind="handoff"[^>]*>\n[\s\S]*?\n<\/tenon-event>\n/, "")
  .replace(/^(?:<tenon-event kind="(?:ledger|references|resources|partners)"[^>]*>\n[\s\S]*?\n<\/tenon-event>\n\n)+/, "")
  .replace(/^<tenon-event kind="(?:task|message|topic)"[^>]*>\n([\s\S]*)\n<\/tenon-event>$/, "$1");
