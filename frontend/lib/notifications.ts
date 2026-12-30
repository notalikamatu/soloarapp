import { api } from "@/lib/api";
import type {
  ApiResponse,
  PaginatedResponse,
  PaginationQuery,
} from "@/types/api";
import type {
  MarkAllReadResult,
  NotificationRecord,
  UnreadNotificationsSummary,
} from "@/types/domain";

export interface ListNotificationsQuery extends PaginationQuery {
  unread_only?: boolean;
}

export const notificationsApi = {
  list: (query: ListNotificationsQuery = {}, signal?: AbortSignal) =>
    api.get<PaginatedResponse<NotificationRecord>>("/notifications", {
      query: {
        unread_only: query.unread_only ? true : undefined,
        page: query.page,
        per_page: query.per_page ?? 25,
      },
      signal,
      cache: "no-store",
    }),

  unreadSummary: (signal?: AbortSignal) =>
    api.get<ApiResponse<UnreadNotificationsSummary>>(
      "/notifications/unread-count",
      {
        signal,
        cache: "no-store",
      },
    ),

  markRead: (id: string) =>
    api.post<ApiResponse<NotificationRecord>>(`/notifications/${id}/read`),

  markAllRead: () =>
    api.post<ApiResponse<MarkAllReadResult>>("/notifications/read-all"),
};
