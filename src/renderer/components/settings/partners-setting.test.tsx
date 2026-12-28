// 搭档设置：列表、空状态、对方不支持和离线，以及详情页里模型、思考深度和放行方式的显示。增删改的流程见 e2e/partners.spec.ts。
import type { Partner, Runtime } from "@tenonade/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it } from "vitest";
import { useApp, type HostState } from "@/state/store";
import { PartnerDetail, PartnersSetting } from "./partners-setting";

const initial = { ...useApp.getInitialState() };
afterEach(() => {
  Object.assign(useApp.getInitialState(), initial);
});

const effort = (defaultValue?: string) => ({
  type: "select" as const, id: "effort", label: "Effort", options: [{ id: "low", label: "low" }, { id: "high", label: "high" }] as [{ id: string; label: string }, { id: string; label: string }],
  ...(defaultValue && { defaultValue }),
});
const runtime: Runtime = {
  type: "Runtime", id: "r", deviceId: "local", harness: "claude", accountId: "default", discoveryStatus: "ready", defaultModelId: "opus",
  models: [
    { id: "opus", label: "Opus 5.6", optionDescriptors: [effort("high")] },
    { id: "sonnet", label: "Sonnet 5.6", optionDescriptors: [effort()] },
    { id: "haiku", label: "Haiku 5.5", optionDescriptors: [] },
  ],
  capabilities: { permissionModes: ["auto", "full-access"], defaultPermissionMode: "auto" } as Runtime["capabilities"],
};
const partner: Partner = { id: "a", name: "代码审查", runtimeId: "r", config: { modelId: "opus", options: { effort: "low" } }, description: "只读审查改动" };

function seedHost(change: Partial<HostState> = {}, supported = true): HostState {
  const { local } = initial.hosts;
  const host: HostState = { ...local, connection: { status: "open" }, features: { ...local.features, partners: supported }, runtimes: [runtime], partners: [], ...change };
  useApp.getInitialState().hosts = { local: host };
  return host;
}
const list = (host: HostState) => renderToStaticMarkup(<PartnersSetting host={host} onOpen={() => {}} />);
const detail = (item?: Partner, change?: Partial<HostState>) =>
  renderToStaticMarkup(<PartnerDetail host={seedHost(change)} partner={item} onBack={() => {}} />);
const canSave = (html: string) => !/<button type="submit"[^>]*disabled=""/.test(html);

it("列表写出名字、描述、模型和思考深度，没有描述时不留空行", () => {
  const html = list(seedHost({ partners: [partner, { id: "b", name: "查资料", runtimeId: "r", config: { modelId: "haiku" } }] }));
  expect(html).toContain("代码审查");
  expect(html).toContain("只读审查改动");
  expect(html).toContain("Opus 5.6 · Low");
  expect(html).toMatch(/Haiku 5\.5</);
  expect(html.match(/block truncate text-meta/g)).toHaveLength(1);
  expect(html).toContain("新建");
});

it("没有搭档时说明用途并提供新建，离线时不能新建", () => {
  const empty = list(seedHost());
  expect(empty).toContain("还没有搭档");
  expect(empty).toMatch(/<button(?![^>]*disabled="")[^>]*data-detail-trigger="partner:new"/);
  expect(list(seedHost({ connection: { status: "reconnecting" } }))).toMatch(/<button[^>]*disabled=""[^>]*data-detail-trigger="partner:new"/);
});

it("对方不支持时只说明要更新", () => {
  const html = list(seedHost({ partners: undefined }, false));
  expect(html).toContain("请先更新那台电脑上的 Tenon");
  expect(html).not.toContain("<button");
});

it("没选过模型和深度时填好默认的，直接能保存；Agent 没有模型可选时不能", () => {
  const unset = detail({ ...partner, config: {} });
  expect(unset).toContain('aria-label="Opus 5.6 · High"');
  expect(canSave(unset)).toBe(true);
  expect(detail({ ...partner, config: { modelId: "sonnet" } })).toContain('aria-label="Sonnet 5.6 · High"');
  expect(detail({ ...partner, config: { modelId: "haiku" } })).toContain('aria-label="Haiku 5.5"');

  const none = detail({ ...partner, config: {} }, { runtimes: [{ ...runtime, models: [] }] });
  expect(none).toContain("选定一个模型后才能保存");
  expect(canSave(none)).toBe(false);
});

it("名称和其他搭档相同或超过 40 字时在名称下标出并不能保存，自己的名字不算", () => {
  const partners = [partner, { ...partner, id: "b", name: "Review" }];
  const same = detail({ ...partner, name: " review " }, { partners });
  expect(same).toMatch(/text-status-error">已有同名的搭档</);
  expect(canSave(same)).toBe(false);
  const own = detail(partner, { partners });
  expect(own).not.toContain("已有同名的搭档");
  expect(canSave(own)).toBe(true);
  expect(canSave(detail({ ...partner, name: "字".repeat(40) }))).toBe(true);
  const long = detail({ ...partner, name: "字".repeat(42) });
  expect(long).toContain("超出 2 个字");
  expect(canSave(long)).toBe(false);
});

it("放行方式留空时写“按交办规则”，不显示 Agent 的默认档", () => {
  const unset = detail(partner);
  expect(unset).toContain('aria-label="按交办规则"');
  expect(unset).not.toContain('aria-label="自动"');
  expect(detail({ ...partner, config: { ...partner.config, permissionMode: "full-access" } })).toContain('aria-label="完全访问"');
});

it("提示词和描述超出上限时标出并不能保存", () => {
  expect(detail({ ...partner, instructions: "字".repeat(4000) })).toContain("4000 / 4000");
  const over = detail({ ...partner, instructions: "字".repeat(4001) });
  expect(over).toMatch(/text-status-error">4001 \/ 4000 · 超出 1 个字/);
  expect(canSave(over)).toBe(false);
  expect(canSave(detail({ ...partner, description: "字".repeat(301) }))).toBe(false);
});

it("只有编辑时能删除，离线时不能保存也不能删除", () => {
  expect(detail()).not.toContain(">删除<");
  expect(detail(partner)).toMatch(/<button type="button"(?![^>]*disabled="")[^>]*>删除</);
  const offline = detail(partner, { connection: { status: "reconnecting" } });
  expect(offline).toMatch(/<button[^>]*disabled=""[^>]*>删除</);
  expect(canSave(offline)).toBe(false);
});
