import { appearance } from "./messages/appearance";
import { avatar } from "./messages/avatar";
import { common } from "./messages/common";
import { composer } from "./messages/composer";
import { input } from "./messages/input";
import { lib } from "./messages/lib";
import { main } from "./messages/main";
import { overview } from "./messages/overview";
import { pages } from "./messages/pages";
import { panels } from "./messages/panels";
import { settings } from "./messages/settings";
import { shell } from "./messages/shell";
import { sidebar } from "./messages/sidebar";
import { steps } from "./messages/steps";
import { topics } from "./messages/topics";
import { updates } from "./messages/updates";
import { thread } from "./messages/thread";

export const zh = { ...common.zh, ...updates.zh, ...appearance.zh, ...avatar.zh, ...shell.zh, ...composer.zh, ...input.zh, ...thread.zh, ...steps.zh, ...settings.zh, ...lib.zh, ...main.zh, ...sidebar.zh, ...overview.zh, ...pages.zh, ...panels.zh, ...topics.zh };
