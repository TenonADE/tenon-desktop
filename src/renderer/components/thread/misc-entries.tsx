import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { answerQuestion } from "@/state/actions";
import type { NoticeEntry, QuestionEntry } from "@/state/session-reducer";

export function NoticeRow({ item }: { item: NoticeEntry }) {
  return (
    <div className={cn("py-1.5 text-center text-xs", item.tone === "error" ? "text-status-error" : "text-fg-subtle")}>
      {item.text}
    </div>
  );
}

export function QuestionCard({ item, sessionId }: { item: QuestionEntry; sessionId: string }) {
  return (
    <div className="py-1.5">
      <div className="rounded-lg border border-line p-3">
        <div className="flex items-center gap-1.5">
          <MessageCircleQuestion className="size-3.5 text-fg-muted" />
          <span className="selectable">{item.prompt}</span>
        </div>
        {item.answer !== undefined ? (
          <div className="mt-1.5 text-xs text-fg-muted">已回答：{item.answer}</div>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {item.options?.map((option) => (
              <Button key={option} size="sm" onClick={() => void answerQuestion(sessionId, item.questionId, option)}>
                {option}
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
