import type { Message } from "./index";

/** 一个区域的中英文文案写在一起，键在两份里必须一一对应。 */
export const messages = <const Z extends Record<string, Message>>(zh: Z, en: Record<keyof Z, Message>) => ({ zh, en });
