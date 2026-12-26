import { expect, it } from "vitest";
import { loadExternalImage, publicImageAddress } from "./remote-image";

it("外链图片只面向公网，不接受凭据、文件、回环、局域网、云元数据或映射地址", async () => {
  for (const value of ["file:///tmp/a.png", "https://a:b@public.example/a.png", "http://127.1/a.png",
    "http://169.254.169.254/a.png", "https://[::1]/a.png", "http://[::ffff:127.0.0.1]/a.png"]) {
    expect(await loadExternalImage(value)).toBeNull();
  }
  for (const ip of ["10.1.2.3", "172.20.0.1", "192.168.0.42", "100.64.0.1"]) expect(publicImageAddress(ip, 4)).toBe(false);
  expect(publicImageAddress("93.184.216.34", 4)).toBe(true);
  expect(publicImageAddress("2606:4700:4700::1111", 6)).toBe(true);
});
