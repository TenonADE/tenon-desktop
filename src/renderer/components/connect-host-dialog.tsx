// 跨机委派涉及的主机还没和桌面端配对时的引导。daemon 之间的配对和授权不给桌面端访问权限，
// 桌面端要用自己的一次性邀请直连那台主机。
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import { closeConnectHost, pairAndOpen } from "@/state/actions";
import { useApp } from "@/state/store";
import { PairLinkForm } from "./pair-link-form";

export function ConnectHostDialog() {
  const request = useApp((state) => state.connectHost);
  const name = request?.name ?? "目标主机";
  const purpose = request?.role === "source" ? "回到发起会话" : "查看、审批和续聊受托会话";
  return (
    <Dialog open={!!request} onOpenChange={(open) => { if (!open) closeConnectHost(); }}>
      <DialogPopup
        title={`连接 ${name}`}
        description={`要${purpose}，桌面端需要直接连接 ${name}。本机 daemon 的跨机授权只用于派发任务，不能代替桌面端访问那台主机。`}
      >
        <ol className="mb-3 list-decimal space-y-1 pl-5 text-xs text-fg-muted">
          <li>在 {name} 上开启局域网监听（tenon lan enable），运行 tenon pair，或在它的桌面端点“生成配对链接”。</li>
          <li>把邀请粘贴到下面。配对成功后切换到 {name} 并打开对应会话。</li>
        </ol>
        <PairLinkForm submitLabel="配对并打开" onSubmit={pairAndOpen} />
      </DialogPopup>
    </Dialog>
  );
}
