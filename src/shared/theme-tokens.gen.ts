// 由 tenon-design 的 tokens/*.json 生成，请勿手改。
// 主题文件可以改的 token。
export const themeTokens = {
  "accent.default": {
    "type": "color",
    "light": "#116ab6",
    "dark": "#1f75d0"
  },
  "accent.link": {
    "type": "color",
    "light": "#116ab6",
    "dark": "#8ec8ff"
  },
  "accent.vivid": {
    "type": "color",
    "light": "#229aef",
    "dark": "#229aef"
  },
  "accent.text": {
    "type": "color",
    "light": "#ffffff",
    "dark": "#ffffff"
  },
  "accent.focus": {
    "type": "color",
    "light": "#116ab6",
    "dark": "#8ec8ff"
  },
  "surface.selected": {
    "type": "color",
    "light": "#e2f0fc",
    "dark": "#213c57"
  },
  "surface.mine": {
    "type": "color",
    "light": "#c1ddf6",
    "dark": "#214f78"
  },
  "surface.app": {
    "type": "color",
    "light": "#f1f1f3",
    "dark": "#131517"
  },
  "surface.sidebar": {
    "type": "color",
    "light": "#ffffff",
    "dark": "#1a1c1e"
  },
  "surface.sunken": {
    "type": "color",
    "light": "#f6f6f8",
    "dark": "#16181b"
  },
  "surface.raised": {
    "type": "color",
    "light": "#ffffff",
    "dark": "#202326"
  },
  "surface.field": {
    "type": "color",
    "light": "#f0f1f3",
    "dark": "#2a2d31"
  },
  "surface.code": {
    "type": "color",
    "light": "#f4f5f7",
    "dark": "#15171a"
  },
  "surface.glass": {
    "type": "color",
    "light": "#ffffffd9",
    "dark": "#24272ad9"
  },
  "surface.hover": {
    "type": "color",
    "light": "#0000000a",
    "dark": "#ffffff0d"
  },
  "surface.popover": {
    "type": "color",
    "light": "#ffffff",
    "dark": "#202326"
  },
  "surface.tooltip": {
    "type": "color",
    "light": "#26292e",
    "dark": "#363a3f"
  },
  "surface.overlay": {
    "type": "color",
    "light": "#00000066",
    "dark": "#00000080"
  },
  "wall.base": {
    "type": "color",
    "light": "#e7eef5",
    "dark": "#111417"
  },
  "wall.top-left": {
    "type": "color",
    "light": "#f5f7fa",
    "dark": "#15191d"
  },
  "wall.top-right": {
    "type": "color",
    "light": "#d2e4f3",
    "dark": "#15242f"
  },
  "wall.bottom-right": {
    "type": "color",
    "light": "#e8e4f3",
    "dark": "#1a1824"
  },
  "radius.sm": {
    "type": "dimension",
    "light": "6px",
    "dark": "6px"
  },
  "radius.md": {
    "type": "dimension",
    "light": "10px",
    "dark": "10px"
  },
  "radius.lg": {
    "type": "dimension",
    "light": "16px",
    "dark": "16px"
  },
  "radius.xl": {
    "type": "dimension",
    "light": "22px",
    "dark": "22px"
  },
  "font.sans": {
    "type": "fontFamily",
    "light": "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    "dark": "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
  },
  "font.mono": {
    "type": "fontFamily",
    "light": "'SF Mono', 'JetBrains Mono', Menlo, Consolas, 'PingFang SC', monospace",
    "dark": "'SF Mono', 'JetBrains Mono', Menlo, Consolas, 'PingFang SC', monospace"
  },
  "text.primary": {
    "type": "color",
    "light": "#111214",
    "dark": "#f1f2f3"
  },
  "text.body": {
    "type": "color",
    "light": "#1f2124",
    "dark": "#e3e5e7"
  },
  "text.secondary": {
    "type": "color",
    "light": "#565c63",
    "dark": "#a7adb3"
  },
  "text.tertiary": {
    "type": "color",
    "light": "#666b72",
    "dark": "#92999f"
  },
  "text.disabled": {
    "type": "color",
    "light": "#b3b7bd",
    "dark": "#5d636a"
  },
  "text.tooltip": {
    "type": "color",
    "light": "#f1f2f3",
    "dark": "#f1f2f3"
  },
  "border.subtle": {
    "type": "color",
    "light": "#00000012",
    "dark": "#ffffff14"
  },
  "border.default": {
    "type": "color",
    "light": "#00000012",
    "dark": "#ffffff14"
  },
  "border.strong": {
    "type": "color",
    "light": "#00000026",
    "dark": "#ffffff26"
  }
} as const;

// 主题改不了的 token：状态、工具和头像颜色，阴影，全圆角。
export const fixedTokens = {
  "radius.full": {
    "type": "dimension",
    "light": "999px",
    "dark": "999px"
  },
  "tool.read": {
    "type": "color",
    "light": "#3c9ce8",
    "dark": "#3c9ce8"
  },
  "tool.search": {
    "type": "color",
    "light": "#8774e1",
    "dark": "#8774e1"
  },
  "tool.edit": {
    "type": "color",
    "light": "#f0922b",
    "dark": "#f0922b"
  },
  "tool.exec": {
    "type": "color",
    "light": "#5f6b7a",
    "dark": "#5f6b7a"
  },
  "tool.think": {
    "type": "color",
    "light": "#9a9fa7",
    "dark": "#9a9fa7"
  },
  "tool.fail": {
    "type": "color",
    "light": "#e5534b",
    "dark": "#e5534b"
  },
  "avatar.blue.from": {
    "type": "color",
    "light": "#52a4e3",
    "dark": "#52a4e3"
  },
  "avatar.blue.to": {
    "type": "color",
    "light": "#2c7cc8",
    "dark": "#2c7cc8"
  },
  "avatar.blue.tint": {
    "type": "color",
    "light": "#e1effb",
    "dark": "#1d3a55"
  },
  "avatar.indigo.from": {
    "type": "color",
    "light": "#8d98ee",
    "dark": "#8d98ee"
  },
  "avatar.indigo.to": {
    "type": "color",
    "light": "#5865ce",
    "dark": "#5865ce"
  },
  "avatar.indigo.tint": {
    "type": "color",
    "light": "#e6e8fb",
    "dark": "#2b2f5c"
  },
  "avatar.pink.from": {
    "type": "color",
    "light": "#e57ea3",
    "dark": "#e57ea3"
  },
  "avatar.pink.to": {
    "type": "color",
    "light": "#c94b7d",
    "dark": "#c94b7d"
  },
  "avatar.pink.tint": {
    "type": "color",
    "light": "#fbe6ef",
    "dark": "#4c2436"
  },
  "avatar.violet.from": {
    "type": "color",
    "light": "#aa94eb",
    "dark": "#aa94eb"
  },
  "avatar.violet.to": {
    "type": "color",
    "light": "#7c5ccd",
    "dark": "#7c5ccd"
  },
  "avatar.violet.tint": {
    "type": "color",
    "light": "#eee7fb",
    "dark": "#3a2a59"
  },
  "avatar.teal.from": {
    "type": "color",
    "light": "#4aaab9",
    "dark": "#4aaab9"
  },
  "avatar.teal.to": {
    "type": "color",
    "light": "#28869a",
    "dark": "#28869a"
  },
  "avatar.teal.tint": {
    "type": "color",
    "light": "#daf1f2",
    "dark": "#173f45"
  },
  "avatar.green.from": {
    "type": "color",
    "light": "#55ae75",
    "dark": "#55ae75"
  },
  "avatar.green.to": {
    "type": "color",
    "light": "#318b54",
    "dark": "#318b54"
  },
  "avatar.green.tint": {
    "type": "color",
    "light": "#e0f2e4",
    "dark": "#1e3f29"
  },
  "avatar.olive.from": {
    "type": "color",
    "light": "#a3a34a",
    "dark": "#a3a34a"
  },
  "avatar.olive.to": {
    "type": "color",
    "light": "#7a7a27",
    "dark": "#7a7a27"
  },
  "avatar.olive.tint": {
    "type": "color",
    "light": "#eff0d8",
    "dark": "#3b3c19"
  },
  "avatar.slate.from": {
    "type": "color",
    "light": "#94a1ae",
    "dark": "#94a1ae"
  },
  "avatar.slate.to": {
    "type": "color",
    "light": "#616e7c",
    "dark": "#616e7c"
  },
  "avatar.slate.tint": {
    "type": "color",
    "light": "#e8ebef",
    "dark": "#333b44"
  },
  "status.waiting": {
    "type": "color",
    "light": "#ad4b00",
    "dark": "#ffa04d"
  },
  "status.waiting-dot": {
    "type": "color",
    "light": "#f0862a",
    "dark": "#ff9438"
  },
  "status.caution": {
    "type": "color",
    "light": "#8c6500",
    "dark": "#e5b83b"
  },
  "status.running": {
    "type": "color",
    "light": "#2a8df0",
    "dark": "#4ba3fb"
  },
  "status.background": {
    "type": "color",
    "light": "#8069dc",
    "dark": "#a897f5"
  },
  "status.error": {
    "type": "color",
    "light": "#bd2f28",
    "dark": "#ff7b72"
  },
  "status.error-solid": {
    "type": "color",
    "light": "#bd2f28",
    "dark": "#cf3f38"
  },
  "status.error-surface": {
    "type": "color",
    "light": "#fce1df",
    "dark": "#43211f"
  },
  "status.success": {
    "type": "color",
    "light": "#1b7a36",
    "dark": "#5fcb7d"
  },
  "status.success-surface": {
    "type": "color",
    "light": "#dcf3e1",
    "dark": "#183524"
  },
  "status.waiting-surface": {
    "type": "color",
    "light": "#fdeedd",
    "dark": "#3b2a18"
  },
  "status.interrupted": {
    "type": "color",
    "light": "#666b72",
    "dark": "#92999f"
  },
  "status.starting": {
    "type": "color",
    "light": "#b3b7bd",
    "dark": "#5d636a"
  },
  "status.unread": {
    "type": "color",
    "light": "#2a8df0",
    "dark": "#4ba3fb"
  },
  "shadow.1": {
    "type": "shadow",
    "light": "0px 1px 2px 0px #1020301a",
    "dark": "0px 1px 2px 0px #00000055"
  },
  "shadow.2": {
    "type": "shadow",
    "light": "0px 2px 14px 0px #1020301f",
    "dark": "0px 2px 14px 0px #00000077"
  },
  "shadow.mine": {
    "type": "shadow",
    "light": "0px 2px 7px 0px #11121426",
    "dark": "0px 0px 0px 0px #00000000"
  }
} as const;

// 深蓝底调，盖在深色上面。
export const navyTokens = {
  "surface.app": "#151e26",
  "surface.sidebar": "#1c2733",
  "surface.sunken": "#18222c",
  "surface.raised": "#1f2b37",
  "surface.field": "#2a3846",
  "surface.code": "#16202a",
  "surface.glass": "#223040d9",
  "surface.tooltip": "#33434f",
  "text.primary": "#f3f6f9",
  "text.body": "#e0e6eb",
  "text.secondary": "#a9b6c2",
  "text.tertiary": "#93a4b4",
  "text.disabled": "#5d6d7b",
  "border.subtle": "#ffffff12",
  "border.strong": "#ffffff24",
  "status.waiting": "#ffa95e",
  "status.caution": "#e8be4a",
  "status.running": "#55aefb",
  "status.error": "#ff8a82",
  "status.error-surface": "#47272c",
  "status.success": "#68d186",
  "status.success-surface": "#18392f",
  "status.waiting-surface": "#3f3426"
} as const;

// 内置主题，sky 是默认。navy 盖在 dark 上面，只在深蓝底调时用。
export const builtinThemes = {
  "sky": {
    "light": {
      "accent.default": "#116ab6",
      "accent.link": "#116ab6",
      "accent.vivid": "#229aef",
      "surface.selected": "#e2f0fc",
      "surface.mine": "#c1ddf6",
      "wall.base": "#e7eef5",
      "wall.top-left": "#f5f7fa",
      "wall.top-right": "#d2e4f3",
      "wall.bottom-right": "#e8e4f3"
    },
    "dark": {
      "accent.default": "#1f75d0",
      "accent.link": "#8ec8ff",
      "accent.vivid": "#229aef",
      "surface.selected": "#213c57",
      "surface.mine": "#214f78",
      "wall.base": "#111417",
      "wall.top-left": "#15191d",
      "wall.top-right": "#15242f",
      "wall.bottom-right": "#1a1824"
    },
    "navy": {
      "wall.base": "#131c25",
      "wall.top-left": "#17212b",
      "wall.top-right": "#17303f",
      "wall.bottom-right": "#1c2036"
    }
  },
  "mint": {
    "light": {
      "accent.default": "#137a56",
      "accent.link": "#137a56",
      "accent.vivid": "#1fa876",
      "surface.selected": "#dcf3e9",
      "surface.mine": "#c0e4d3",
      "wall.base": "#e8f1ec",
      "wall.top-left": "#f6f8ee",
      "wall.top-right": "#cfe7dc",
      "wall.bottom-right": "#e2eed4"
    },
    "dark": {
      "accent.default": "#1a7d5a",
      "accent.link": "#62d0a2",
      "accent.vivid": "#1fa876",
      "surface.selected": "#1c4134",
      "surface.mine": "#1f5442",
      "wall.base": "#101513",
      "wall.top-left": "#161a15",
      "wall.top-right": "#13271f",
      "wall.bottom-right": "#1a2016"
    },
    "navy": {
      "wall.base": "#121d1f",
      "wall.top-left": "#17231f",
      "wall.top-right": "#143029",
      "wall.bottom-right": "#1b2a22"
    }
  },
  "amber": {
    "light": {
      "accent.default": "#8d5c0c",
      "accent.link": "#8d5c0c",
      "accent.vivid": "#c0820f",
      "surface.selected": "#f9edd3",
      "surface.mine": "#eedcb4",
      "wall.base": "#f4eee3",
      "wall.top-left": "#faf6ec",
      "wall.top-right": "#f3dfc0",
      "wall.bottom-right": "#f1dcd2"
    },
    "dark": {
      "accent.default": "#8f5f12",
      "accent.link": "#e6b65c",
      "accent.vivid": "#c0820f",
      "surface.selected": "#42341a",
      "surface.mine": "#54411d",
      "wall.base": "#151310",
      "wall.top-left": "#1a1814",
      "wall.top-right": "#2a2114",
      "wall.bottom-right": "#261a17"
    },
    "navy": {
      "wall.base": "#181c20",
      "wall.top-left": "#20201e",
      "wall.top-right": "#2d271c",
      "wall.bottom-right": "#292024"
    }
  },
  "lilac": {
    "light": {
      "accent.default": "#6a55c4",
      "accent.link": "#6652bc",
      "accent.vivid": "#8a73e4",
      "surface.selected": "#ebe7fb",
      "surface.mine": "#d7cff6",
      "wall.base": "#ebe8f4",
      "wall.top-left": "#f7f3fa",
      "wall.top-right": "#dad5f2",
      "wall.bottom-right": "#f3dfec"
    },
    "dark": {
      "accent.default": "#6f5bc9",
      "accent.link": "#b3a4fa",
      "accent.vivid": "#8a73e4",
      "surface.selected": "#332c57",
      "surface.mine": "#41367a",
      "wall.base": "#131218",
      "wall.top-left": "#18161d",
      "wall.top-right": "#211d33",
      "wall.bottom-right": "#271a26"
    },
    "navy": {
      "wall.base": "#151a28",
      "wall.top-left": "#1b1d2c",
      "wall.top-right": "#24234a",
      "wall.bottom-right": "#2a2036"
    }
  },
  "rose": {
    "light": {
      "accent.default": "#b23767",
      "accent.link": "#b23767",
      "accent.vivid": "#dc5589",
      "surface.selected": "#fbe4ed",
      "surface.mine": "#f4ccda",
      "wall.base": "#f4eaee",
      "wall.top-left": "#fbf4f1",
      "wall.top-right": "#f1d5e0",
      "wall.bottom-right": "#e8dff3"
    },
    "dark": {
      "accent.default": "#b23f6b",
      "accent.link": "#f692b7",
      "accent.vivid": "#dc5589",
      "surface.selected": "#4a2536",
      "surface.mine": "#642c45",
      "wall.base": "#161214",
      "wall.top-left": "#1b1617",
      "wall.top-right": "#2c1a22",
      "wall.bottom-right": "#1e1a28"
    },
    "navy": {
      "wall.base": "#191a24",
      "wall.top-left": "#211c26",
      "wall.top-right": "#331f30",
      "wall.bottom-right": "#22213a"
    }
  },
  "plain": {
    "light": {
      "accent.default": "#46515e",
      "accent.link": "#46515e",
      "accent.vivid": "#66727f",
      "surface.selected": "#e6e9ec",
      "surface.mine": "#ced4da",
      "wall.base": "#ededf0",
      "wall.top-left": "#ededf0",
      "wall.top-right": "#ededf0",
      "wall.bottom-right": "#ededf0"
    },
    "dark": {
      "accent.default": "#56626f",
      "accent.link": "#b9c4ce",
      "accent.vivid": "#66727f",
      "surface.selected": "#33393f",
      "surface.mine": "#3a434c",
      "wall.base": "#121416",
      "wall.top-left": "#121416",
      "wall.top-right": "#121416",
      "wall.bottom-right": "#121416"
    },
    "navy": {
      "wall.base": "#141c24",
      "wall.top-left": "#141c24",
      "wall.top-right": "#141c24",
      "wall.bottom-right": "#141c24"
    }
  }
} as const;
