"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  CheckCheck,
  ExternalLink,
  Lock,
  RefreshCw,
  Rocket,
  Unlock,
} from "lucide-react";
import { motion } from "motion/react";

import {
  APPLE_SNAPPY_SPRING,
  SmoothReveal,
} from "@/components/motion/motion-primitives";
import { ApiErrorBanner } from "@/components/forms/api-error-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { getErrorMessage } from "@/lib/api";
import { notificationsApi } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import type {
  BatchNotificationEventKey,
  NotificationRecord,
} from "@/types/domain";

type NotificationFilter = "all" | "unread";

const POLL_INTERVAL_MS = 15_000;

function formatRelativeTime(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(then).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function resolveEventKey(
  record: NotificationRecord,
): BatchNotificationEventKey | null {
  const metaEvent = record.metadata?.event;
  if (
    metaEvent === "opened" ||
    metaEvent === "reopened" ||
    metaEvent === "closed"
  ) {
    return metaEvent;
  }
  if (record.notification_type === "batch.opened") return "opened";
  if (record.notification_type === "batch.reopened") return "reopened";
  if (record.notification_type === "batch.closed") return "closed";
  return null;
}

function eventVisual(event: BatchNotificationEventKey | null): {
  label: string;
  badgeVariant: "success" | "warning" | "secondary";
  toastVariant: "success" | "warning" | "info";
  icon: React.ReactNode;
} {
  if (event === "opened") {
    return {
      label: "Batch Open",
      badgeVariant: "success",
      toastVariant: "success",
      icon: <Rocket className="h-3.5 w-3.5 text-success" />,
    };
  }
  if (event === "reopened") {
    return {
      label: "Batch Reopened",
      badgeVariant: "success",
      toastVariant: "success",
      icon: <Unlock className="h-3.5 w-3.5 text-success" />,
    };
  }
  if (event === "closed") {
    return {
      label: "Batch Closed",
      badgeVariant: "warning",
      toastVariant: "warning",
      icon: <Lock className="h-3.5 w-3.5 text-warning" />,
    };
  }
  return {
    label: "Update",
    badgeVariant: "secondary",
    toastVariant: "info",
    icon: <Bell className="h-3.5 w-3.5 text-primary" />,
  };
}

/**
 * Live customer notification bell + slide-over inbox.
 * Polls `/notifications/unread-count`, announces newly opened/reopened/closed batches
 * with live toasts, and broadcasts `wessbids:batch-status-changed` so open bid screens
 * immediately reflect updated batch status.
 */
export function NotificationBell() {
  const router = useRouter();
  const { toast } = useToast();

  const [open, setOpen] = React.useState(false);
  const [filter, setFilter] = React.useState<NotificationFilter>("all");
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [items, setItems] = React.useState<NotificationRecord[]>([]);
  const [listError, setListError] = React.useState<unknown>(null);
  const [listTick, setListTick] = React.useState(0);
  const [resolvedListKey, setResolvedListKey] = React.useState("");
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [isMarkingAll, setIsMarkingAll] = React.useState(false);

  const initializedRef = React.useRef(false);
  const lastAnnouncedIdRef = React.useRef<string | null>(null);

  const listRequestKey = open ? `${filter}:${listTick}` : "";
  const isLoadingList =
    open && Boolean(listRequestKey) && resolvedListKey !== listRequestKey;

  // Poll unread summary in the background and toast when a new batch alert arrives
  React.useEffect(() => {
    let active = true;
    let inFlight: AbortController | null = null;

    function pollSummary() {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return;
      }
      inFlight?.abort();
      const controller = new AbortController();
      inFlight = controller;

      notificationsApi
        .unreadSummary(controller.signal)
        .then((res) => {
          if (!active) return;
          const summary = res.data;
          setUnreadCount(summary.unread_count);

          const latest = summary.latest_unread;
          if (!initializedRef.current) {
            initializedRef.current = true;
            lastAnnouncedIdRef.current = latest?.id ?? null;
            return;
          }

          if (latest && latest.id !== lastAnnouncedIdRef.current) {
            lastAnnouncedIdRef.current = latest.id;
            const visual = eventVisual(resolveEventKey(latest));
            toast({
              variant: visual.toastVariant,
              title: latest.title,
              description: latest.body,
            });
            window.dispatchEvent(
              new CustomEvent("wessbids:batch-status-changed", {
                detail: latest.metadata ?? {},
              }),
            );
            setListTick((t) => t + 1);
          }
        })
        .catch(() => {
          // Ignore transient polling failures
        });
    }

    pollSummary();
    const timer = window.setInterval(pollSummary, POLL_INTERVAL_MS);

    function handleWake() {
      if (document.visibilityState === "visible") {
        pollSummary();
      }
    }

    window.addEventListener("focus", pollSummary);
    document.addEventListener("visibilitychange", handleWake);

    return () => {
      active = false;
      inFlight?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", pollSummary);
      document.removeEventListener("visibilitychange", handleWake);
    };
  }, [toast]);

  // Fetch full notification list whenever the sheet is open or filter/tick changes
  React.useEffect(() => {
    if (!open || !listRequestKey) return;
    const controller = new AbortController();
    const requestKey = listRequestKey;

    notificationsApi
      .list(
        { unread_only: filter === "unread", page: 1, per_page: 40 },
        controller.signal,
      )
      .then((res) => {
        setListError(null);
        setItems(res.data);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setListError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setResolvedListKey(requestKey);
        }
      });

    return () => controller.abort();
  }, [open, filter, listRequestKey]);

  async function handleOpenNotification(record: NotificationRecord) {
    if (!record.read_at) {
      setBusyId(record.id);
      try {
        const res = await notificationsApi.markRead(record.id);
        setItems((prev) =>
          filter === "unread"
            ? prev.filter((item) => item.id !== record.id)
            : prev.map((item) => (item.id === record.id ? res.data : item)),
        );
        setUnreadCount((count) => Math.max(0, count - 1));
      } catch (err) {
        toast({
          variant: "destructive",
          title: "Could not mark notification read",
          description: getErrorMessage(err),
        });
      } finally {
        setBusyId(null);
      }
    }

    const actionUrl =
      typeof record.metadata?.action_url === "string" &&
      record.metadata.action_url.startsWith("/")
        ? record.metadata.action_url
        : null;

    if (actionUrl) {
      setOpen(false);
      if (record.metadata?.auction_id && record.metadata?.batch_id) {
        window.dispatchEvent(
          new CustomEvent("wessbids:select-batch", {
            detail: {
              auctionId: record.metadata.auction_id,
              batchId: record.metadata.batch_id,
            },
          }),
        );
      }
      router.push(actionUrl);
    }
  }

  async function handleMarkAllRead() {
    if (isMarkingAll || unreadCount === 0) return;
    setIsMarkingAll(true);
    try {
      const res = await notificationsApi.markAllRead();
      const nowIso = new Date().toISOString();
      setUnreadCount(0);
      setItems((prev) =>
        filter === "unread"
          ? []
          : prev.map((item) =>
              item.read_at ? item : { ...item, read_at: nowIso },
            ),
      );
      if (res.data.marked_count > 0) {
        toast({
          variant: "success",
          title: "Notifications cleared",
          description: `Marked ${res.data.marked_count} notification(s) as read.`,
        });
      }
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Could not mark notifications read",
        description: getErrorMessage(err),
      });
    } finally {
      setIsMarkingAll(false);
    }
  }

  const badgeText = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <>
      <motion.button
        type="button"
        whileTap={{ scale: 0.94 }}
        transition={APPLE_SNAPPY_SPRING}
        onClick={() => {
          setOpen(true);
          setListTick((t) => t + 1);
        }}
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : "Notifications"
        }
        title="Batch notifications"
        className={cn(
          "relative flex h-9 items-center justify-center gap-1.5 rounded-none px-2.5 text-xs font-medium transition-colors",
          unreadCount > 0
            ? "bg-primary-soft text-primary hover:bg-accent"
            : "bg-secondary text-foreground hover:bg-accent",
        )}
      >
        <Bell className="h-4 w-4 shrink-0" />
        {unreadCount > 0 ? (
          <span className="bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none tabular-nums text-primary-foreground">
            {badgeText}
          </span>
        ) : null}
      </motion.button>

      <Sheet
        open={open}
        onOpenChange={setOpen}
        side="right"
        title="Notifications"
        description="Live batch open, reopen, and close updates for your authorized auctions."
        className="w-[96vw] max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs
              variant="segmented"
              value={filter}
              onValueChange={(next) => setFilter(next as NotificationFilter)}
              options={[
                { value: "all", label: "All" },
                {
                  value: "unread",
                  label: "Unread",
                  count: unreadCount > 0 ? unreadCount : undefined,
                },
              ]}
            />

            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={() => setListTick((t) => t + 1)}
              >
                Refresh
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={isMarkingAll}
                disabled={unreadCount === 0}
                leftIcon={<CheckCheck className="h-3.5 w-3.5" />}
                onClick={handleMarkAllRead}
              >
                Mark all read
              </Button>
            </div>
          </div>

          {listError ? <ApiErrorBanner error={listError} /> : null}

          <SmoothReveal
            isLoading={isLoadingList}
            skeleton={
              <div className="space-y-2">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-24 w-full" />
                ))}
              </div>
            }
          >
            {items.length === 0 ? (
              <EmptyState
                title={
                  filter === "unread"
                    ? "You're all caught up"
                    : "No notifications yet"
                }
                description={
                  filter === "unread"
                    ? "You have no unread batch notifications."
                    : "When an administrator opens, reopens, or closes a batch, your alert will appear here."
                }
              />
            ) : (
              <div className="space-y-2">
                {items.map((record) => {
                  const isUnread = !record.read_at;
                  const event = resolveEventKey(record);
                  const visual = eventVisual(event);
                  const isBusy = busyId === record.id;
                  const hasAction =
                    typeof record.metadata?.action_url === "string" &&
                    record.metadata.action_url.startsWith("/");

                  return (
                    <button
                      key={record.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        void handleOpenNotification(record);
                      }}
                      className={cn(
                        "relative block w-full rounded-none p-4 text-left transition-colors disabled:cursor-not-allowed",
                        isUnread
                          ? "bg-primary-soft hover:bg-secondary"
                          : "bg-muted hover:bg-secondary",
                      )}
                    >
                      {isUnread ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-0 left-0 w-1 bg-primary"
                        />
                      ) : null}

                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center bg-card">
                            {visual.icon}
                          </span>
                          <Badge variant={visual.badgeVariant} dot={isUnread}>
                            {visual.label}
                          </Badge>
                        </div>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {formatRelativeTime(record.created_at)}
                        </span>
                      </div>

                      <p className="mt-2.5 text-sm font-semibold text-foreground">
                        {record.title}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        {record.body}
                      </p>

                      {hasAction ? (
                        <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] font-medium text-primary">
                          <span className="truncate">
                            {record.metadata?.auction_title
                              ? `${record.metadata.auction_title}${record.metadata.batch_name ? ` · ${record.metadata.batch_name}` : ""}`
                              : "Open Bid Sheets"}
                          </span>
                          <span className="inline-flex shrink-0 items-center gap-1">
                            <span>Open</span>
                            <ExternalLink className="h-3 w-3" />
                          </span>
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </SmoothReveal>
        </div>
      </Sheet>
    </>
  );
}
