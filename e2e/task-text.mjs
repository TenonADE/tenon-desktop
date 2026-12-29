/** 取出其他会话交来的任务或消息原文，去掉交接带来的内容，其余输入原样返回。 */
export const taskText = (text) => text.replace(/^<tenon-event kind="handoff"[^>]*>\n[\s\S]*?\n<\/tenon-event>\n/, "").replace(/^<tenon-event kind="(?:task|message|topic)"[^>]*>\n([\s\S]*)\n<\/tenon-event>$/, "$1");
