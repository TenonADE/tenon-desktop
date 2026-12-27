// 演示图片：画一张像界面截图的图。名字不同，标题和颜色也不同。
const COLORS = ["#4f7fe8", "#d9784a", "#3f9b7a", "#8a68d6", "#c2566f"];

/** PNG 的字节。标题取文件名里扩展名前面的部分。 */
export function drawPicture(name: string): Uint8Array<ArrayBuffer> {
  const [width, height] = [1200, 750];
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const c = canvas.getContext("2d")!;
  const color = COLORS[[...name].reduce((sum, char) => sum + char.codePointAt(0)!, 0) % COLORS.length]!;
  const box = (fill: string, x: number, y: number, w: number, h: number, radius = 8) => {
    c.fillStyle = fill;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    c.fill();
  };
  box("#f6f7f9", 0, 0, width, height, 0);
  // 顶栏
  box("#ffffff", 0, 0, width, 72, 0);
  box(color, 32, 22, 28, 28, 8);
  [920, 1000, 1080].forEach((x) => box("#d9dde3", x, 31, 56, 10, 5));
  // 首屏
  box(color, 32, 104, width - 64, 300, 20);
  c.fillStyle = "#ffffff";
  c.font = "600 56px system-ui, sans-serif";
  c.fillText(name.replace(/\.\w+$/, ""), 80, 220);
  box("rgba(255, 255, 255, 0.6)", 80, 256, 420, 14, 7);
  box("rgba(255, 255, 255, 0.6)", 80, 284, 320, 14, 7);
  box("#ffffff", 80, 328, 148, 44, 22);
  box("rgba(255, 255, 255, 0.22)", 740, 144, 380, 220, 14);
  // 三张卡片
  [0, 1, 2].forEach((at) => {
    const x = 32 + at * 389;
    box("#ffffff", x, 436, 357, 282, 16);
    box("#e9ecf1", x + 24, 460, 309, 128, 10);
    box("#c9ced7", x + 24, 612, 180, 14, 7);
    box("#e3e6eb", x + 24, 642, 290, 10, 5);
    box("#e3e6eb", x + 24, 664, 240, 10, 5);
  });
  return Uint8Array.from(atob(canvas.toDataURL("image/png").split(",")[1]!), (char) => char.charCodeAt(0));
}
