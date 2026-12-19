import type { PairingOfferResult } from "@tenonade/protocol";
import { Check, ChevronDown, Copy, Laptop, Link2, Network, Plus, Server } from "lucide-react";
import { useEffect, useState } from "react";
import type { Hosts, HostResult } from "../../../shared/bridge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogPopup } from "@/components/ui/dialog";
import {
  Menu, MenuItem, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger,
} from "@/components/ui/menu";
import { Spinner } from "@/components/ui/spinner";
import { toastError } from "@/components/ui/toast";
import { createPairingOffer, startClient } from "@/state/actions";
import { useApp } from "@/state/store";

function Offer({ offer }: { offer: PairingOfferResult }) {
  const [now, setNow] = useState(Date.now);
  const [copied, setCopied] = useState(false);
  const seconds = Math.max(0, Math.ceil((offer.expiresAt - now) / 1000));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!seconds) return <p className="text-status-error">链接已过期，请重新生成。</p>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(offer.link);
      setCopied(true);
    } catch {
      toastError("复制失败", "请手动选中并复制链接");
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <textarea
        readOnly spellCheck={false} aria-label="生成的配对链接" value={offer.link} rows={4}
        className="selectable resize-none rounded-md border border-line bg-sunken p-2 font-mono text-xs break-all"
      />
      <div className="flex items-center justify-between">
        <span className="text-xs text-fg-muted tabular-nums">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} 后过期
        </span>
        <Button variant="primary" onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />}{copied ? "已复制" : "复制链接"}
        </Button>
      </div>
    </div>
  );
}

export function HostSwitcher() {
  const current = useApp((state) => state.host);
  const localPort = useApp((state) => state.localPort);
  const [menu, setMenu] = useState(false);
  const [hosts, setHosts] = useState<Hosts>();
  const [target, setTarget] = useState<string>();
  const [offer, setOffer] = useState<PairingOfferResult>();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!menu) return;
    let active = true;
    const update = async () => {
      try {
        const next = await window.tenon!.listHosts(localPort);
        if (active) setHosts(next);
      } catch {
        if (!active) return;
        setMenu(false);
        toastError("无法读取主机列表");
      }
    };
    void update();
    const timer = setInterval(() => void update(), 2000);
    return () => { active = false; clearInterval(timer); };
  }, [menu, localPort]);

  function dismiss() {
    setTarget(undefined);
    setOffer(undefined);
    setLink("");
    setError("");
  }

  async function change(action: Promise<HostResult>) {
    setBusy(true);
    try {
      const result = await action;
      if (!result.ok) {
        if (target) setError(result.error);
        else toastError("切换主机失败", result.error);
        return;
      }
      dismiss();
      setHosts(undefined);
      startClient(false, result.current);
    } catch {
      toastError("切换主机失败");
    } finally {
      setBusy(false);
    }
  }

  async function generate() {
    try {
      setOffer(await createPairingOffer());
    } catch (cause) {
      toastError("生成配对链接失败", cause instanceof Error ? cause.message : undefined);
    }
  }

  return (
    <div className="shrink-0 px-2 pb-3">
      <Menu open={menu} onOpenChange={setMenu}>
        <MenuTrigger
          render={<Button variant="ghost" disabled={busy} className="w-full justify-start gap-2 text-fg" />}
          aria-label={`切换主机，当前为${current?.name ?? "本机"}`}
        >
          {current ? <Server /> : <Laptop />}
          <span className="min-w-0 flex-1 truncate text-left">{current?.name ?? "本机"}</span>
          <ChevronDown className="text-fg-subtle" />
        </MenuTrigger>
        <MenuPopup>
          <div className="w-56">
            <MenuLabel>连接主机</MenuLabel>
            <MenuRadioGroup value={current?.id ?? ""} onValueChange={(value) =>
              void change(window.tenon!.selectHost(value ? String(value) : null))}>
              <MenuRadioItem value="" closeOnClick><Laptop className="size-3.5" />本机</MenuRadioItem>
              {hosts?.paired.map((host) => (
                <MenuRadioItem key={host.id} value={host.id} closeOnClick>
                  <Server className="size-3.5 shrink-0" />
                  <span className="truncate">{host.name}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            {!!hosts?.discovered.length && <MenuLabel>局域网中未配对的主机</MenuLabel>}
            {hosts?.discovered.map((host) => (
              <MenuItem key={host.id} onClick={() => setTarget(host.name)}>
                <Network className="size-3.5 shrink-0 text-fg-muted" />
                <span className="truncate">{host.name}</span>
              </MenuItem>
            ))}
            <div className="my-1 border-t border-line-subtle" />
            <MenuItem onClick={() => setTarget("另一台主机")}><Plus className="size-3.5" />添加主机</MenuItem>
            {!current && localPort && (
              <MenuItem onClick={() => void generate()}><Link2 className="size-3.5" />生成配对链接</MenuItem>
            )}
          </div>
        </MenuPopup>
      </Menu>
      <Dialog open={!!target || !!offer} onOpenChange={(open) => { if (!open && !busy) dismiss(); }}>
        {offer ? (
          <DialogPopup title="本机配对链接" description="只分享给可信的人。链接限用一次，重新生成会使旧链接失效。">
            <Offer offer={offer} />
          </DialogPopup>
        ) : (
          <DialogPopup
            title="添加主机"
            description={`在 ${target ?? "另一台主机"} 上运行 tenon pair，或在那台机器的桌面端点击“生成配对链接”。`}
          >
            <form className="flex flex-col gap-3" onSubmit={(event) => {
              event.preventDefault();
              if (link.trim() && !busy) void change(window.tenon!.pairHost(link.trim()));
            }}>
              <input
                aria-label="配对链接" type="password" autoComplete="off" placeholder="在这里粘贴配对链接"
                className="selectable h-9 rounded-md border border-line bg-sunken px-2.5 outline-none placeholder:text-fg-subtle focus:border-line-strong"
                value={link} disabled={busy} onChange={(event) => { setLink(event.target.value); setError(""); }}
              />
              {error && <p role="alert" className="text-xs text-status-error">{error}</p>}
              <Button type="submit" variant="primary" className="self-end" disabled={busy || !link.trim()}>
                {busy && <Spinner />}{busy ? "正在配对…" : "配对并连接"}
              </Button>
            </form>
          </DialogPopup>
        )}
      </Dialog>
    </div>
  );
}
