"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Download,
  Eye,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  Rocket,
  Search,
  Unlock,
  Upload,
  Users,
} from "lucide-react";

import { formatAuctionDateTime } from "@/components/admin/auctions/auction-ui-helpers";
import { ApiErrorBanner } from "@/components/forms/api-error-banner";
import { FormField } from "@/components/forms/form-field";
import { PageHeader } from "@/components/layout/page-header";
import { SmoothReveal } from "@/components/motion/motion-primitives";
import { BidderFileSheet } from "@/components/admin/bids/bidder-file-sheet";
import { CommissionPanel } from "@/components/admin/bids/commission-panel";
import { LotOffersSheet } from "@/components/admin/bids/lot-offers-sheet";
import { ReturnedSheetsPanel } from "@/components/admin/bids/returned-sheets-panel";
import { DataTableShell } from "@/components/tables/data-table-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { getErrorMessage } from "@/lib/api";
import { auctionsApi } from "@/lib/auctions";
import {
  biddingApi,
  type AdminAggregatedFilter,
} from "@/lib/bidding";
import type { PaginationMeta } from "@/types/api";
import type {
  AdminAggregatedBid,
  AdminAuctionBidOverview,
  AuctionBatchRecord,
  AuctionRecord,
  CustomerSubmittedFile,
  DeductionScope,
} from "@/types/domain";

function formatUsd(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined || raw === "") return "—";
  const num = typeof raw === "number" ? raw : Number.parseFloat(raw);
  if (!Number.isFinite(num)) return "—";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

type AdminBidsTab = "aggregated" | "customer_files" | "returned_sheets";

const DEDUCTION_TAGS: Partial<Record<DeductionScope, string>> = {
  manual: "Manual",
  per_customer: "Bidder",
  per_file: "File",
  global: "All",
};

function readCell(
  cells: Record<string, string> | undefined,
  targetKey: string,
): string | null {
  if (!cells) return null;
  const direct = cells[targetKey];
  if (direct && direct.trim()) return direct.trim();
  const lowered = targetKey.toLowerCase();
  for (const [k, v] of Object.entries(cells)) {
    if (k.trim().toLowerCase() === lowered && v && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

function AdminBidsConsole() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const initialAuctionId = searchParams.get("auction_id") ?? "";
  const initialBatchId = searchParams.get("batch_id") ?? "";

  const [auctions, setAuctions] = React.useState<AuctionRecord[]>([]);
  const [selectedAuctionId, setSelectedAuctionId] =
    React.useState(initialAuctionId);
  const [isLoadingAuctions, setIsLoadingAuctions] = React.useState(true);

  const [batches, setBatches] = React.useState<AuctionBatchRecord[]>([]);
  const [selectedBatchId, setSelectedBatchId] = React.useState(initialBatchId);
  const [batchesResolvedAuctionId, setBatchesResolvedAuctionId] =
    React.useState("");

  const [overview, setOverview] =
    React.useState<AdminAuctionBidOverview | null>(null);
  const [overviewError, setOverviewError] = React.useState<unknown>(null);
  const [reloadTick, setReloadTick] = React.useState(0);
  const [overviewResolvedKey, setOverviewResolvedKey] = React.useState("");

  const [activeTab, setActiveTab] = React.useState<AdminBidsTab>("aggregated");

  // Aggregated highest-bids filters
  const [selectedImportId, setSelectedImportId] = React.useState<string>("");
  const [searchInput, setSearchInput] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [aggFilter, setAggFilter] =
    React.useState<AdminAggregatedFilter>("all");
  const [page, setPage] = React.useState(1);

  const [aggRows, setAggRows] = React.useState<AdminAggregatedBid[]>([]);
  const [aggPagination, setAggPagination] = React.useState<
    PaginationMeta | undefined
  >(undefined);
  const [aggError, setAggError] = React.useState<unknown>(null);
  const [aggResolvedKey, setAggResolvedKey] = React.useState("");

  const batchesReady =
    Boolean(selectedAuctionId) &&
    batchesResolvedAuctionId === selectedAuctionId;
  const isLoadingBatches = Boolean(selectedAuctionId) && !batchesReady;
  const selectedBatch = React.useMemo(
    () => batches.find((b) => b.id === selectedBatchId) ?? null,
    [batches, selectedBatchId],
  );
  const selectedAuction = React.useMemo(
    () => auctions.find((a) => a.id === selectedAuctionId) ?? null,
    [auctions, selectedAuctionId],
  );
  const [isUpdatingBatchStatus, setIsUpdatingBatchStatus] =
    React.useState(false);
  const hasScopedBatch = batchesReady && Boolean(selectedBatchId);

  const overviewRequestKey = hasScopedBatch
    ? `${selectedAuctionId}:${selectedBatchId}:${reloadTick}`
    : "";
  const isLoadingOverview =
    isLoadingBatches ||
    (Boolean(overviewRequestKey) &&
      overviewResolvedKey !== overviewRequestKey);

  const aggRequestKey = hasScopedBatch
    ? `${selectedAuctionId}:${selectedBatchId}:${selectedImportId}:${debouncedSearch}:${aggFilter}:${page}:${reloadTick}`
    : "";
  const isLoadingAgg =
    isLoadingBatches ||
    (Boolean(aggRequestKey) && aggResolvedKey !== aggRequestKey);

  // Competing bids & tie-breaker drawer
  const [inspectItem, setInspectItem] =
    React.useState<AdminAggregatedBid | null>(null);

  // Individual customer files filter + preview drawer
  const [customerFileSearch, setCustomerFileSearch] = React.useState("");
  const [customerFileSheetFilter, setCustomerFileSheetFilter] =
    React.useState("");
  const [previewFile, setPreviewFile] =
    React.useState<CustomerSubmittedFile | null>(null);

  const reload = React.useCallback(() => setReloadTick((t) => t + 1), []);

  async function handleBatchStatusAction(
    action: "publish" | "close" | "reopen",
  ) {
    if (!selectedAuctionId || !selectedBatch) return;
    setIsUpdatingBatchStatus(true);
    try {
      if (action === "publish") {
        await auctionsApi.publishBatch(selectedAuctionId, selectedBatch.id);
        toast({
          variant: "success",
          title: "Batch opened for bidding",
          description: `"${selectedBatch.batch_name}" is now live and authorized customers have been notified.`,
        });
      } else if (action === "close") {
        await auctionsApi.closeBatch(selectedAuctionId, selectedBatch.id);
        toast({
          variant: "info",
          title: "Batch closed",
          description: `"${selectedBatch.batch_name}" is closed, bids are locked, and customers have been notified.`,
        });
      } else {
        await auctionsApi.reopenBatch(selectedAuctionId, selectedBatch.id);
        toast({
          variant: "success",
          title: "Batch reopened for bidding",
          description: `"${selectedBatch.batch_name}" is open again, bids are unlocked, and authorized customers have been notified.`,
        });
      }
      reload();
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Could not update batch status",
        description: getErrorMessage(err),
      });
    } finally {
      setIsUpdatingBatchStatus(false);
    }
  }

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load auctions
  React.useEffect(() => {
    const controller = new AbortController();
    auctionsApi
      .list(
        { per_page: 100, sort_by: "created_at", sort_dir: "desc" },
        controller.signal,
      )
      .then((res) => {
        setAuctions(res.data);
        setSelectedAuctionId((prev) => {
          if (prev && res.data.some((a) => a.id === prev)) return prev;
          const live = res.data.find((a) => a.status === "published");
          return live?.id ?? res.data[0]?.id ?? "";
        });
      })
      .catch(() => { })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingAuctions(false);
      });
    return () => controller.abort();
  }, []);

  // Load batches for the selected auction
  React.useEffect(() => {
    if (!selectedAuctionId) return;
    const controller = new AbortController();
    const auctionId = selectedAuctionId;
    auctionsApi
      .listBatches(auctionId, controller.signal)
      .then((res) => {
        setBatches(res.data);
        setSelectedBatchId((prev) => {
          if (prev && res.data.some((b) => b.id === prev)) return prev;
          return (
            res.data.find((b) => b.status === "published")?.id ??
            res.data.find((b) => b.status === "closed")?.id ??
            res.data[0]?.id ??
            ""
          );
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setBatches([]);
          setSelectedBatchId("");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setBatchesResolvedAuctionId(auctionId);
        }
      });
    return () => controller.abort();
  }, [selectedAuctionId, reloadTick]);

  // Load auction bid overview (sheets + customer files + KPIs) strictly for chosen batch
  React.useEffect(() => {
    if (!selectedAuctionId || !selectedBatchId || !overviewRequestKey) return;
    const controller = new AbortController();
    const requestKey = overviewRequestKey;
    biddingApi
      .getAdminBidOverview(
        selectedAuctionId,
        selectedBatchId,
        controller.signal,
      )
      .then((res) => {
        setOverviewError(null);
        setOverview(res.data);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setOverview(null);
        setOverviewError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setOverviewResolvedKey(requestKey);
      });
    return () => controller.abort();
  }, [selectedAuctionId, selectedBatchId, overviewRequestKey]);

  // Load aggregated highest bids strictly for chosen batch
  React.useEffect(() => {
    if (!selectedAuctionId || !selectedBatchId || !aggRequestKey) return;
    const controller = new AbortController();
    const requestKey = aggRequestKey;
    biddingApi
      .listAdminAggregatedBids(
        selectedAuctionId,
        {
          auction_batch_id: selectedBatchId,
          import_id: selectedImportId || undefined,
          search: debouncedSearch || undefined,
          filter: aggFilter,
          page,
          per_page: 100,
        },
        controller.signal,
      )
      .then((res) => {
        setAggError(null);
        setAggRows(res.data);
        setAggPagination(res.pagination);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setAggRows([]);
        setAggError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setAggResolvedKey(requestKey);
      });
    return () => controller.abort();
  }, [
    selectedAuctionId,
    selectedBatchId,
    selectedImportId,
    debouncedSearch,
    aggFilter,
    page,
    aggRequestKey,
  ]);

  // Prefer the refreshed row, so the drawer shows the result of an edit.
  const inspectedLot = inspectItem
    ? (aggRows.find((r) => r.auction_item_id === inspectItem.auction_item_id) ??
      inspectItem)
    : null;

  const filteredCustomerFiles = React.useMemo(() => {
    const list = overview?.customer_files ?? [];
    return list.filter((f) => {
      if (customerFileSheetFilter && f.import_id !== customerFileSheetFilter) {
        return false;
      }
      if (customerFileSearch.trim()) {
        const q = customerFileSearch.trim().toLowerCase();
        return (
          f.username.toLowerCase().includes(q) ||
          f.customer_full_name.toLowerCase().includes(q) ||
          (f.customer_company_name ?? "").toLowerCase().includes(q) ||
          f.original_filename.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [overview, customerFileSheetFilter, customerFileSearch]);

  if (isLoadingAuctions) {
    return <PageSkeleton />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bids & Highest-Bid Aggregation"
        description="Inspect the highest Unit Offer Price per Listing Id across all Verizon sheets, resolve tied highest offers, and review or download every individual customer's bid file."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {selectedBatch?.status === "published" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={isUpdatingBatchStatus}
                leftIcon={<Lock className="h-4 w-4" />}
                onClick={() => handleBatchStatusAction("close")}
              >
                Close Batch
              </Button>
            ) : null}
            {selectedBatch?.status === "closed" &&
            selectedAuction?.status === "published" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={isUpdatingBatchStatus}
                leftIcon={<Unlock className="h-4 w-4" />}
                onClick={() => handleBatchStatusAction("reopen")}
              >
                Reopen Batch
              </Button>
            ) : null}
            {(selectedBatch?.status === "draft" ||
              selectedBatch?.status === "ready_for_review") &&
            selectedAuction?.status === "published" ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                isLoading={isUpdatingBatchStatus}
                leftIcon={<Rocket className="h-4 w-4" />}
                onClick={() => handleBatchStatusAction("publish")}
              >
                Open Batch
              </Button>
            ) : null}
            {selectedAuctionId ? (
              <Button
                type="button"
                variant={
                  activeTab === "returned_sheets" ? "default" : "secondary"
                }
                size="sm"
                leftIcon={<Upload className="h-4 w-4" />}
                onClick={() => setActiveTab("returned_sheets")}
              >
                Upload Client Bids
              </Button>
            ) : null}
            {selectedAuctionId ? (
              <Link
                href={`/admin/exports?auction_id=${selectedAuctionId}${selectedBatchId ? `&batch_id=${selectedBatchId}` : ""}${selectedImportId ? `&import_id=${selectedImportId}` : ""}`}
              >
                <Button size="sm" leftIcon={<Download className="h-4 w-4" />}>
                  Export Studio
                </Button>
              </Link>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={<RefreshCw className="h-4 w-4" />}
              onClick={reload}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {/* Auction + Batch Selector + Overview KPIs */}
      <div className="space-y-4 bg-muted p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField id="admin-bids-auction" label="Selected Auction">
            <Select
              id="admin-bids-auction"
              value={selectedAuctionId}
              placeholder="Choose an auction…"
              options={auctions.map((a) => ({
                value: a.id,
                label: a.title,
                description: `${a.status.toUpperCase()}${a.reference_code ? ` · ${a.reference_code}` : ""}`,
              }))}
              onValueChange={(next) => {
                if (next === selectedAuctionId) return;
                setBatches([]);
                setSelectedBatchId("");
                setOverview(null);
                setAggRows([]);
                setAggPagination(undefined);
                setSelectedAuctionId(next);
                setSelectedImportId("");
                setCustomerFileSheetFilter("");
                setPage(1);
              }}
            />
          </FormField>

          <FormField
            id="admin-bids-batch"
            label="Selected Batch"
            hint="All bids, aggregation, commission, and offline uploads run strictly inside this batch."
          >
            <Select
              id="admin-bids-batch"
              value={selectedBatchId}
              disabled={!selectedAuctionId || isLoadingBatches || batches.length === 0}
              placeholder={
                isLoadingBatches
                  ? "Loading batches…"
                  : batches.length === 0
                    ? "No batches in this auction"
                    : "Choose a batch…"
              }
              options={batches.map((b) => ({
                value: b.id,
                label: b.batch_name,
                description: `${b.status.toUpperCase()}${b.reference_code ? ` · ${b.reference_code}` : ""} · ${b.item_count.toLocaleString()} lots${b.batch_date ? ` · ${b.batch_date}` : ""}`,
              }))}
              onValueChange={(next) => {
                if (next === selectedBatchId) return;
                setOverview(null);
                setAggRows([]);
                setAggPagination(undefined);
                setSelectedBatchId(next);
                setSelectedImportId("");
                setCustomerFileSheetFilter("");
                setPage(1);
              }}
            />
          </FormField>
        </div>

        {overviewError ? <ApiErrorBanner error={overviewError} /> : null}

        <SmoothReveal
          isLoading={isLoadingOverview}
          skeleton={
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          }
        >
          {overview ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              <div className="bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Highest Bids Total
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
                  {formatUsd(overview.highest_bid_total_value)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {overview.listings_with_bids.toLocaleString()} /{" "}
                  {overview.total_listings.toLocaleString()} lots bid (
                  {overview.total_sheets} files)
                </p>
              </div>
              <div className="bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Verizon Total
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-primary">
                  {formatUsd(overview.adjusted_bid_total_value)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {overview.has_any_deductions
                    ? "After commission"
                    : "No commission set"}
                </p>
              </div>
              <div className="bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Commission Total
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-success">
                  {formatUsd(overview.total_margin_value)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {overview.deduction_skipped_count > 0
                    ? `${overview.deduction_skipped_count} low-price lot(s) skipped`
                    : "Added back on award return"}
                </p>
              </div>
              <div className="bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Bidding Customers
                </p>
                <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
                  {overview.participating_customers}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {overview.customer_files.length} submitted file(s)
                </p>
              </div>
              <div className="bg-card p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  Highest-Bid Ties
                </p>
                <p
                  className={`mt-1 text-xl font-bold tabular-nums ${overview.tied_listings > 0
                      ? "text-warning"
                      : "text-foreground"
                    }`}
                >
                  {overview.tied_listings}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Earliest bid wins by default
                </p>
              </div>
            </div>
          ) : null}
        </SmoothReveal>
      </div>

      {/* Main View Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as AdminBidsTab)}
        options={[
          {
            value: "aggregated",
            label: "Aggregated Highest Bids",
            count: overview?.listings_with_bids,
          },
          {
            value: "customer_files",
            label: "Individual Customer Bid Files",
            count: overview?.customer_files.length,
          },
          { value: "returned_sheets", label: "Upload Client Bids" },
        ]}
      />

      {/* TAB 1: AGGREGATED HIGHEST BIDS */}
      {activeTab === "aggregated" ? (
        <div className="space-y-4">
          {overview && overview.sheets.length > 0 ? (
            <CommissionPanel
              auctionId={overview.auction_id}
              auctionBatchId={selectedBatchId || undefined}
              reloadTick={reloadTick}
              skippedCount={overview.deduction_skipped_count}
              onSaved={reload}
            />
          ) : null}

          {/* File Switcher */}
          {overview && overview.sheets.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedImportId("");
                  setPage(1);
                }}
                className={`px-3.5 py-2 text-xs font-semibold transition-colors ${selectedImportId === ""
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-foreground hover:bg-secondary"
                  }`}
              >
                All Files Combined ({overview.total_listings.toLocaleString()})
              </button>
              {overview.sheets.map((sheet) => {
                const active = selectedImportId === sheet.import_id;
                return (
                  <button
                    key={sheet.import_id}
                    type="button"
                    onClick={() => {
                      setSelectedImportId(sheet.import_id);
                      setPage(1);
                    }}
                    className={`flex items-center gap-2 px-3.5 py-2 text-xs font-semibold transition-colors ${active
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted text-foreground hover:bg-secondary"
                      }`}
                  >
                    <span className="font-mono">{sheet.original_stem}</span>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] tabular-nums ${active
                          ? "bg-background text-foreground"
                          : "bg-card text-muted-foreground"
                        }`}
                    >
                      {sheet.listings_with_bids}/{sheet.total_listings}
                    </span>
                    {Number.parseFloat(sheet.effective_deduction) > 0 ? (
                      <span
                        className={`px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${active
                            ? "bg-background text-primary"
                            : "bg-primary-soft text-primary"
                          }`}
                      >
                        -${sheet.effective_deduction}
                      </span>
                    ) : null}
                    {sheet.tied_listings > 0 ? (
                      <span className="bg-warning px-1.5 py-0.5 text-[10px] tabular-nums text-warning-foreground">
                        {sheet.tied_listings} tie
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Filters Bar */}
          <div className="flex flex-col gap-3 bg-muted p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-full sm:w-72">
                <Input
                  value={searchInput}
                  sanitizer="search"
                  clearable
                  leftAddon={<Search className="h-3.5 w-3.5" />}
                  placeholder="Search Listing Id, Description, Sales Customer…"
                  onValueChange={setSearchInput}
                />
              </div>
              <div className="w-full sm:w-44">
                <Select
                  value={aggFilter}
                  options={[
                    { value: "all", label: "All listings" },
                    { value: "with_bids", label: "With bids only" },
                    { value: "unbid", label: "Unbid only" },
                    { value: "ties_only", label: "Tied highest bids" },
                  ]}
                  onValueChange={(next) => {
                    setAggFilter(next as AdminAggregatedFilter);
                    setPage(1);
                  }}
                />
              </div>
            </div>

            {selectedAuctionId ? (
              <Link
                href={`/admin/exports?auction_id=${selectedAuctionId}${selectedBatchId ? `&batch_id=${selectedBatchId}` : ""}${selectedImportId ? `&import_id=${selectedImportId}` : ""}`}
              >
                <Button
                  type="button"
                  size="sm"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                >
                  Configure &amp; Export Highest Bids
                </Button>
              </Link>
            ) : null}
          </div>

          {aggError ? <ApiErrorBanner error={aggError} /> : null}

          <DataTableShell
            isLoading={isLoadingAgg}
            isEmpty={aggRows.length === 0}
            pagination={aggPagination}
            onPageChange={setPage}
            emptyTitle="No aggregated listings match this filter"
            emptyDescription="Publish Verizon bid sheets and wait for customer offers, or clear your current filters."
          >
            <table className="w-full min-w-[1040px] text-left text-xs">
              <thead>
                <tr className="bg-secondary text-[11px] font-semibold text-muted-foreground">
                  <th className="whitespace-nowrap px-3 py-3">Listing Id</th>
                  <th className="whitespace-nowrap px-3 py-3">OEM</th>
                  <th className="whitespace-nowrap px-3 py-3">SKU</th>
                  <th className="whitespace-nowrap px-3 py-3">Description</th>
                  <th className="whitespace-nowrap px-3 py-3">Disposition</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right">
                    Quantity
                  </th>
                  <th className="whitespace-nowrap bg-primary-soft px-3 py-3 text-right text-primary">
                    Unit_Offer_Price
                  </th>
                  <th className="whitespace-nowrap px-3 py-3">Code</th>
                  <th className="whitespace-nowrap px-3 py-3">
                    Sales Customer
                  </th>
                </tr>
              </thead>
              <tbody>
                {aggRows.map((row, idx) => {
                  const oem = row.category ?? readCell(row.cells, "OEM");
                  const sku = row.sku ?? readCell(row.cells, "SKU");
                  const desc =
                    row.description ?? readCell(row.cells, "Description");
                  const disp =
                    row.grade ?? readCell(row.cells, "Disposition");
                  const codeVal =
                    row.code || readCell(row.cells, "Code") || "N/A";
                  const hasDeduction =
                    Number.parseFloat(row.deduction_amount) > 0;

                  return (
                    <tr
                      key={row.auction_item_id}
                      onClick={() => {
                        if (row.bid_count > 0) {
                          setInspectItem(row);
                        }
                      }}
                      className={`${idx % 2 === 0 ? "bg-card" : "bg-muted"} ${
                        row.bid_count > 0 ? "cursor-pointer hover:bg-accent" : ""
                      }`}
                    >
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <p className="font-mono font-semibold text-foreground">
                          {row.source_item_id}
                        </p>
                        {selectedImportId === "" ? (
                          <p className="font-mono text-[10px] text-muted-foreground">
                            {row.original_stem}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {oem ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px]">
                        {sku ?? "—"}
                      </td>
                      <td
                        className="max-w-[260px] truncate px-3 py-2.5"
                        title={desc ?? ""}
                      >
                        {desc ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {disp ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums">
                        {row.quantity}
                      </td>
                      <td className="whitespace-nowrap bg-primary-soft px-3 py-2.5 text-right font-mono tabular-nums">
                        <p className="font-bold text-primary">
                          {formatUsd(row.adjusted_unit_price)}
                        </p>
                        {row.deduction_skipped ? (
                          <div className="mt-0.5 flex justify-end">
                            <Badge variant="warning">Skipped</Badge>
                          </div>
                        ) : hasDeduction ? (
                          <p className="text-[10px] text-muted-foreground">
                            Bid {formatUsd(row.winning_unit_price)} ·{" "}
                            <span className="text-success">
                              -{formatUsd(row.deduction_amount)}
                            </span>
                            {DEDUCTION_TAGS[row.deduction_scope]
                              ? ` (${DEDUCTION_TAGS[row.deduction_scope]})`
                              : ""}
                          </p>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-muted-foreground">
                        {codeVal}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.winning_username ? (
                            <span className="font-mono font-semibold text-foreground">
                              {row.winning_username}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                          {row.bid_count > 1 ? (
                            <Badge variant="secondary">
                              {row.bid_count} bids
                            </Badge>
                          ) : null}
                          {row.has_tie ? (
                            <Badge variant="warning">
                              TIE ({row.tied_bid_count})
                            </Badge>
                          ) : null}
                          {row.has_tie_override ? (
                            <Badge variant="info">Override</Badge>
                          ) : null}
                          {row.price_warning_triggered ? (
                            <span
                              title={
                                row.price_warning_summary ??
                                "Outside historical price range"
                              }
                            >
                              <Badge variant="warning">Price Outlier</Badge>
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </DataTableShell>
        </div>
      ) : null}

      {/* TAB 2: INDIVIDUAL CUSTOMER BID FILES */}
      {activeTab === "customer_files" ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 bg-muted p-4 sm:flex-row sm:items-center">
            <div className="w-full sm:w-72">
              <Input
                value={customerFileSearch}
                sanitizer="search"
                clearable
                leftAddon={<Search className="h-3.5 w-3.5" />}
                placeholder="Search customer username, name, file…"
                onValueChange={setCustomerFileSearch}
              />
            </div>
            <div className="w-full sm:w-56">
              <Select
                value={customerFileSheetFilter}
                options={[
                  { value: "", label: "All Verizon files" },
                  ...(overview?.sheets ?? []).map((s) => ({
                    value: s.import_id,
                    label: s.original_stem,
                    description: s.original_filename,
                  })),
                ]}
                onValueChange={setCustomerFileSheetFilter}
              />
            </div>
          </div>

          {filteredCustomerFiles.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No individual customer bid files submitted yet"
              description="Submit bids on the customer portal or upload Excel/CSV bid files directly from clients who bid offline."
              action={
                selectedAuctionId ? (
                  <Button
                    type="button"
                    size="sm"
                    leftIcon={<Upload className="h-4 w-4" />}
                    onClick={() => setActiveTab("returned_sheets")}
                  >
                    Upload Client Bids
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {filteredCustomerFiles.map((file) => (
                <div
                  key={`${file.import_id}-${file.customer_id}`}
                  className="flex flex-col justify-between gap-4 bg-muted p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm font-bold text-foreground">
                        {file.customer_filename}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        Customer:{" "}
                        <span className="font-semibold text-foreground">
                          {file.username}
                        </span>{" "}
                        ({file.customer_company_name ?? file.customer_full_name})
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Sale: {file.original_stem}
                        {file.source_filename
                          ? ` · Received as ${file.source_filename}`
                          : ""}
                      </p>
                    </div>
                    {file.is_offline ? (
                      <Badge variant="outline">Offline</Badge>
                    ) : (
                      <FileSpreadsheet className="h-4 w-4 shrink-0 text-primary" />
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-card p-3 text-xs">
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        Bids
                      </p>
                      <p className="mt-0.5 font-semibold tabular-nums">
                        {file.bid_count.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        Units
                      </p>
                      <p className="mt-0.5 font-semibold tabular-nums">
                        {file.total_units.toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        Total Offer
                      </p>
                      <p className="mt-0.5 font-mono font-semibold tabular-nums text-primary">
                        {formatUsd(file.total_offer_value)}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      Submitted {formatAuctionDateTime(file.last_submitted_at)}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        leftIcon={<Eye className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setPreviewFile(file);
                        }}
                      >
                        View &amp; Edit
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() =>
                          biddingApi.downloadAdminCustomerSheet(
                            file.auction_id,
                            file.import_id,
                            file.customer_id,
                            file.customer_filename,
                            "xlsx",
                          )
                        }
                      >
                        Excel
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() =>
                          biddingApi.downloadAdminCustomerSheet(
                            file.auction_id,
                            file.import_id,
                            file.customer_id,
                            file.customer_filename.replace(/\.xlsx$/i, ".csv"),
                            "csv",
                          )
                        }
                      >
                        CSV
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {activeTab === "returned_sheets" && selectedAuctionId && selectedBatchId ? (
        <ReturnedSheetsPanel
          key={`${selectedAuctionId}:${selectedBatchId}`}
          auctionId={selectedAuctionId}
          auctionBatchId={selectedBatchId}
          batchName={selectedBatch?.batch_name}
          sheets={overview?.sheets ?? []}
          onSaved={reload}
          onViewAggregated={() => setActiveTab("aggregated")}
        />
      ) : activeTab === "returned_sheets" && batchesReady && !selectedBatchId ? (
        <EmptyState
          icon={<Upload className="h-5 w-5" />}
          title="No batch available in this auction"
          description="Create a batch and publish Verizon bid sheets on the Imports page before uploading offline client bid files."
        />
      ) : null}

      <LotOffersSheet
        lot={inspectedLot}
        reloadTick={reloadTick}
        onClose={() => setInspectItem(null)}
        onChanged={reload}
      />
      <BidderFileSheet
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onChanged={reload}
      />
    </div>
  );
}

export default function AdminBidsPage() {
  return (
    <React.Suspense fallback={<PageSkeleton />}>
      <AdminBidsConsole />
    </React.Suspense>
  );
}
