/** 为跨平台文件系统保留扩展名的空间，也不要让标题决定保存目录。 */
export function artifactName(title: string) {
  const clean = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, "").trim();
  let name = "";
  for (const char of clean) {
    if (Buffer.byteLength(name + char) > 249) break;
    name += char;
  }
  name = name.replace(/[. ]+$/, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) name = "_" + name;
  return (name || "artifact") + ".tenon";
}
