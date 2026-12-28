import { appearance } from "./messages/appearance";
import type { MessageKey, Message } from "./index";
import { avatar } from "./messages/avatar";
import { common } from "./messages/common";
import { composer } from "./messages/composer";
import { domo } from "./messages/domo";
import { feedback } from "./messages/feedback";
import { input } from "./messages/input";
import { lib } from "./messages/lib";
import { main } from "./messages/main";
import { onboarding } from "./messages/onboarding";
import { overview } from "./messages/overview";
import { pages } from "./messages/pages";
import { panels } from "./messages/panels";
import { settings } from "./messages/settings";
import { shell } from "./messages/shell";
import { sidebar } from "./messages/sidebar";
import { steps } from "./messages/steps";
import { tools } from "./messages/tools";
import { topics } from "./messages/topics";
import { updates } from "./messages/updates";
import { thread } from "./messages/thread";

export const en: Record<MessageKey, Message> = {
  ...common.en, ...updates.en, ...appearance.en, ...avatar.en, ...shell.en, ...composer.en, ...domo.en, ...feedback.en, ...input.en, ...thread.en, ...steps.en, ...settings.en, ...lib.en, ...main.en, ...sidebar.en, ...onboarding.en, ...overview.en, ...pages.en, ...panels.en, ...tools.en, ...topics.en,
};
