import { appearance } from "./messages/appearance";
import { common } from "./messages/common";
import { composer } from "./messages/composer";
import { input } from "./messages/input";
import { lib } from "./messages/lib";
import { main } from "./messages/main";
import { overview } from "./messages/overview";
import { pages } from "./messages/pages";
import { settings } from "./messages/settings";
import { shell } from "./messages/shell";
import { sidebar } from "./messages/sidebar";
import { statusView } from "./messages/status-view";
import { steps } from "./messages/steps";
import { thread } from "./messages/thread";

export const zh = { ...common.zh, ...appearance.zh, ...shell.zh, ...composer.zh, ...input.zh, ...thread.zh, ...steps.zh, ...settings.zh, ...lib.zh, ...main.zh, ...sidebar.zh, ...statusView.zh, ...overview.zh, ...pages.zh };
