// 设置页的“设计版”分类：切换演示数据、叠加异常情况、更新设计版、复制触发词。文字只有中文。
import { CopyIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { SettingsGroup, SettingsRow } from "@/components/settings/group";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { toastManager } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import type { DemoMode, DesignInfo } from "../../shared/design";
import { setMode, useDemo, useDesignUpdate } from "./demo";

const MODES: { value: DemoMode; label: string }[] = [
  { value: "fresh", label: "全新安装" },
  { value: "started", label: "刚开始用" },
  { value: "daily", label: "日常使用" },
  { value: "many", label: "数据很多" },
];

const SWITCHES = [
  { key: "offline", label: "其他电脑离线", description: "除本机外的电脑都连不上" },
  { key: "loggedOut", label: "Agent 未登录", description: "原本可用的 Agent 变成未登录" },
  { key: "slow", label: "加载很慢", description: "每个请求多等约 2.5 秒" },
  { key: "failing", label: "操作失败", description: "会改数据的操作都返回失败，读取照常" },
] as const;

/** 在对话里发这些话，看对应的回复。 */
const PHRASES: [string, string][] = [
  ["按计划", "逐步做完一份计划，跑测试前等批准"],
  ["改配置", "批准前先看改动，可以总是允许（放在开头）"],
  ["完整构建", "一个要跑几秒的步骤，看进行中的用时"],
  ["后台构建", "回复结束后命令还在后台跑"],
  ["带说明的提问", "每个选项都带说明的提问"],
  ["长命令", "一行放不下的命令"],
  ["长代码", "长代码一边输出一边显示"],
  ["内部工具", "Tenon 自己的工具和 MCP 工具"],
  ["模拟出错", "等几秒后这一轮失败"],
  ["演示对话链接", "回复里带指向其他对话的链接"],
  ["演示后台命令", "一条在后台运行的命令"],
  ["演示空白对话", "一个没有内容的对话"],
];

export function copy(text: string): void {
  void navigator.clipboard.writeText(text).then(
    () => toastManager.add({ title: `已复制“${text}”` }),
    () => toastManager.add({ title: "复制失败", type: "error" }),
  );
}

const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

function Update() {
  const bridge = window.tenonDesign;
  const update = useDesignUpdate((state) => state.update);
  const [info, setInfo] = useState<DesignInfo>();
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState<number>();
  const [result, setResult] = useState<{ text: string; failed?: boolean }>();
  useEffect(() => void bridge?.info().then(setInfo, () => {}), [bridge]);

  async function check() {
    setBusy(true);
    setResult(undefined);
    try {
      const found = await bridge!.check();
      useDesignUpdate.setState({ update: found });
      if (!found) setResult({ text: "已经是最新版" });
    } catch (error) {
      setResult({ text: `检查失败：${reason(error)}`, failed: true });
    }
    setBusy(false);
  }

  async function install() {
    setBusy(true);
    setResult(undefined);
    setPercent(0);
    try {
      await bridge!.install(setPercent);
    } catch (error) {
      setResult({ text: `更新失败：${reason(error)}`, failed: true });
      setPercent(undefined);
      setBusy(false);
    }
  }

  return (
    <SettingsGroup title="设计版更新" note="设置里的“更新”页是演示，这里才是真的。">
      <SettingsRow
        label={info ? `设计版 ${info.build}` : "设计版"}
        hint={bridge ? result && <span role="status" className={result.failed ? "text-status-error" : undefined}>{result.text}</span> : "只有设计版应用里可以更新"}
      >
        <Button size="sm" disabled={!bridge || busy} onClick={() => void check()}>检查更新</Button>
      </SettingsRow>
      {update && (
        <SettingsRow label={`新版：设计版 ${update.build}`} hint={<span className="whitespace-pre-line">{update.notes}</span>}>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void install()}>
            {percent === undefined ? "更新并重启" : `下载中 ${Math.round(percent)}%`}
          </Button>
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}

export function DesignerSettings() {
  const demo = useDemo();
  return (
    <>
      <SettingsGroup title="演示数据">
        <div className="flex flex-col gap-2 py-3">
          <Segmented label="演示数据" wide options={MODES} value={demo.mode} onChange={(mode) => { if (mode !== demo.mode) setMode(mode); }} />
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 text-meta text-fg-muted">切换后数据恢复初始，主题和语言不变</p>
            <Button size="sm" onClick={() => setMode(demo.mode)}>恢复初始数据</Button>
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup title="叠加情况">
        {SWITCHES.map(({ key, label, description }) => (
          <Toggle key={key} label={label} description={description} checked={demo[key]} onChange={(on) => useDemo.setState({ [key]: on })} />
        ))}
      </SettingsGroup>
      <Update />
      <SettingsGroup title="可以试的话" note="点一下复制，粘到对话里发送。" flush>
        <ul className="flex flex-col">
          {PHRASES.map(([phrase, effect]) => (
            <li key={phrase} className="border-line-subtle not-first:border-t">
              <button
                type="button" onClick={() => copy(phrase)}
                className="flex min-h-row w-full items-center gap-3 px-4 py-2 text-left outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset"
              >
                <span className="shrink-0 text-ui text-fg">{phrase}</span>
                <span className="min-w-0 flex-1 text-meta text-fg-muted">{effect}</span>
                <CopyIcon aria-hidden className="size-icon shrink-0 text-fg-subtle" />
              </button>
            </li>
          ))}
        </ul>
      </SettingsGroup>
    </>
  );
}
