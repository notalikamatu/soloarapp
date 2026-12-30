"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  Award,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Search,
  Trophy,
  Upload,
} from "lucide-react";

import { formatAuctionDateTime } from "@/components/admin/auctions/auction-ui-helpers";
import { AwardInvoicesPanel } from "@/components/admin/results/award-invoices-panel";
import { EditOutcomeDialog } from "@/components/admin/results/edit-outcome-dialog";
import { ApiErrorBanner } from "@/components/forms/api-error-banner";
import { FormField } from "@/components/forms/form-field";
import { PageHeader } from "@/components/layout/page-header";
import { SmoothReveal } from "@/components/motion/motion-primitives";
import { DataTableShell } from "@/components/tables/data-table-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Input } from "@/components/ui/input";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { getErrorMessage } from "@/lib/api";
import { auctionsApi } from "@/lib/auctions";
import { exportsApi } from "@/lib/exports";
import { resultsApi } from "@/lib/results";
import type { PaginationMeta } from "@/types/api";
import type {
  AuctionBatchRecord,
  AuctionRecord,
  AuctionResultRecord,
  CustomerWinnerSummary,
  ExportRecord,
  MatchVerizonWonResult,
  OutcomeStatus,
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

const OUTCOME_BADGES: Partial<
  Record<
    OutcomeStatus,
    { label: string; variant: "success" | "secondary" | "warning" }
  >
> = {
  won: { label: "Won", variant: "success" },
  lost: { label: "Lost", variant: "secondary" },
  pending: { label: "Needs review", variant: "warning" },
};

interface WonFileMatchOutcome {
  filename: string;
  status: "matched" | "failed";
  result?: MatchVerizonWonResult;
  error?: string;
}

function parseMoney(raw: string | null | undefined): number {
  if (!raw) return 0;
  const num = Number.parseFloat(raw);
  return Number.isFinite(num) ? num : 0;
}

function AdminResultsConsole() {
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const initialAuctionId = searchParams.get("auction_id") ?? "";
  const initialBatchId = searchParams.get("batch_id") ?? "";

  const [auctions, setAuctions] = React.useState<AuctionRecord[]>([]);
  const [selectedAuctionId, setSelectedAuctionId] =
    React.useState(initialAuctionId);
  const [batches, setBatches] = React.useState<AuctionBatchRecord[]>([]);
  const [selectedBatchId, setSelectedBatchId] = React.useState(initialBatchId);
  const [batchesResolvedAuctionId, setBatchesResolvedAuctionId] =
    React.useState("");
  const [auctionExports, setAuctionExports] = React.useState<ExportRecord[]>(
    [],
  );
  const [selectedExportId, setSelectedExportId] = React.useState("");
  const [isLoadingInitial, setIsLoadingInitial] = React.useState(true);

  // Upload Verizon Won Bids state (supports one or multiple files at once)
  const [wonFiles, setWonFiles] = React.useState<File[]>([]);
  const [isMatching, setIsMatching] = React.useState(false);
  const [matchProgress, setMatchProgress] = React.useState<{
    current: number;
    total: number;
    filename: string;
  } | null>(null);
  const [matchError, setMatchError] = React.useState<unknown>(null);
  const [lastMatchOutcomes, setLastMatchOutcomes] = React.useState<
    WonFileMatchOutcome[]
  >([]);

  // Per-customer winners breakdown
  const [winners, setWinners] = React.useState<CustomerWinnerSummary[]>([]);

  // Persisted auction results list
  const [results, setResults] = React.useState<AuctionResultRecord[]>([]);
  const [pagination, setPagination] = React.useState<
    PaginationMeta | undefined
  >(undefined);
  const [page, setPage] = React.useState(1);
  const [searchInput, setSearchInput] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [customerFilter, setCustomerFilter] = React.useState("");
  const [outcomeFilter, setOutcomeFilter] = React.useState<OutcomeStatus | "">(
    "won",
  );
  const [editingResult, setEditingResult] =
    React.useState<AuctionResultRecord | null>(null);
  const [resultsError, setResultsError] = React.useState<unknown>(null);
  const [reloadTick, setReloadTick] = React.useState(0);
  const [winnersResolvedKey, setWinnersResolvedKey] = React.useState("");
  const [resultsResolvedKey, setResultsResolvedKey] = React.useState("");

  const batchesReady =
    Boolean(selectedAuctionId) &&
    batchesResolvedAuctionId === selectedAuctionId;
  const isLoadingBatches = Boolean(selectedAuctionId) && !batchesReady;
  const selectedBatch = React.useMemo(
    () => batches.find((b) => b.id === selectedBatchId) ?? null,
    [batches, selectedBatchId],
  );
  const hasScopedBatch = batchesReady && Boolean(selectedBatchId);

  const winnersRequestKey = hasScopedBatch
    ? `${selectedAuctionId}:${selectedBatchId}:${reloadTick}`
    : "";
  const isLoadingWinners =
    isLoadingBatches ||
    (Boolean(winnersRequestKey) && winnersResolvedKey !== winnersRequestKey);

  const resultsRequestKey = hasScopedBatch
    ? `${selectedAuctionId}:${selectedBatchId}:${customerFilter}:${outcomeFilter}:${debouncedSearch}:${page}:${reloadTick}`
    : "";
  const isLoadingResults =
    isLoadingBatches ||
    (Boolean(resultsRequestKey) && resultsResolvedKey !== resultsRequestKey);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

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
          return res.data[0]?.id ?? "";
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingInitial(false);
      });
    return () => controller.abort();
  }, []);

  // Load batches for selected auction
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

  // Load saved aggregated exports (winner snapshots) strictly for selected auction + batch
  React.useEffect(() => {
    if (!selectedAuctionId || !selectedBatchId || !batchesReady) return;
    const controller = new AbortController();
    exportsApi
      .list(
        {
          auction_id: selectedAuctionId,
          auction_batch_id: selectedBatchId,
          per_page: 50,
        },
        controller.signal,
      )
      .then((res) => {
        setAuctionExports(res.data.filter((e) => e.snapshot_count > 0));
      })
      .catch(() => {
        if (!controller.signal.aborted) setAuctionExports([]);
      });
    return () => controller.abort();
  }, [selectedAuctionId, selectedBatchId, batchesReady, reloadTick]);

  // Load grouped winning customers strictly for chosen batch
  React.useEffect(() => {
    if (!selectedAuctionId || !selectedBatchId || !winnersRequestKey) return;
    const controller = new AbortController();
    const requestKey = winnersRequestKey;
    resultsApi
      .listAuctionWinners(
        selectedAuctionId,
        selectedBatchId,
        controller.signal,
      )
      .then((res) => setWinners(res.data))
      .catch(() => {
        if (!controller.signal.aborted) setWinners([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setWinnersResolvedKey(requestKey);
      });
    return () => controller.abort();
  }, [selectedAuctionId, selectedBatchId, winnersRequestKey]);

  // Load paginated results table strictly for chosen batch
  React.useEffect(() => {
    if (!selectedAuctionId || !selectedBatchId || !resultsRequestKey) return;
    const controller = new AbortController();
    const requestKey = resultsRequestKey;
    resultsApi
      .list(
        {
          auction_id: selectedAuctionId,
          auction_batch_id: selectedBatchId,
          customer_id: customerFilter || undefined,
          outcome_status: outcomeFilter,
          search: debouncedSearch || undefined,
          page,
          per_page: 50,
        },
        controller.signal,
      )
      .then((res) => {
        setResults(res.data);
        setPagination(res.pagination);
        setResultsError(null);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setResults([]);
        setResultsError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setResultsResolvedKey(requestKey);
      });
    return () => controller.abort();
  }, [
    selectedAuctionId,
    selectedBatchId,
    customerFilter,
    outcomeFilter,
    debouncedSearch,
    page,
    resultsRequestKey,
  ]);

  const aggregatedMatch = React.useMemo(() => {
    if (lastMatchOutcomes.length === 0) return null;
    const succeeded = lastMatchOutcomes.filter(
      (item): item is WonFileMatchOutcome & { result: MatchVerizonWonResult } =>
        item.status === "matched" && Boolean(item.result),
    );
    const failed = lastMatchOutcomes.filter((item) => item.status === "failed");

    let matchedWon = 0;
    let lost = 0;
    let notAwarded = 0;
    let review = 0;
    let unmatched = 0;
    let wonValue = 0;
    let verizonCost = 0;
    let deductionAddedBack = 0;
    const unmatchedSamples: {
      filename: string;
      row_number: number;
      listing_id: string | null;
    }[] = [];

    for (const item of succeeded) {
      const r = item.result;
      matchedWon += r.matched_won_count;
      lost += r.lost_count;
      notAwarded += r.not_awarded_count;
      review += r.review_count;
      unmatched += r.unmatched_count;
      wonValue += parseMoney(r.total_won_value);
      verizonCost += parseMoney(r.total_verizon_cost);
      deductionAddedBack += parseMoney(r.total_deduction_added_back);
      for (const u of r.unmatched_rows) {
        if (unmatchedSamples.length < 10) {
          unmatchedSamples.push({
            filename: r.uploaded_filename,
            row_number: u.row_number,
            listing_id: u.listing_id,
          });
        }
      }
    }

    return {
      totalFiles: lastMatchOutcomes.length,
      succeededCount: succeeded.length,
      failedCount: failed.length,
      matchedWon,
      lost,
      notAwarded,
      review,
      unmatched,
      wonValue,
      verizonCost,
      deductionAddedBack,
      unmatchedSamples,
      outcomes: lastMatchOutcomes,
    };
  }, [lastMatchOutcomes]);

  async function handleMatchWonBids(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedAuctionId || !selectedBatchId || wonFiles.length === 0) return;

    setMatchError(null);
    setIsMatching(true);
    setLastMatchOutcomes([]);

    const outcomes: WonFileMatchOutcome[] = [];
    const failedFiles: File[] = [];
    let totalMatchedWon = 0;
    let totalWonValue = 0;
    let latestWinnerCount = 0;

    try {
      for (let i = 0; i < wonFiles.length; i++) {
        const file = wonFiles[i];
        setMatchProgress({
          current: i + 1,
          total: wonFiles.length,
          filename: file.name,
        });
        try {
          const res = await resultsApi.matchVerizonWonBids({
            auction_id: selectedAuctionId,
            auction_batch_id: selectedBatchId,
            file,
            export_id: selectedExportId || undefined,
          });
          outcomes.push({
            filename: res.data.uploaded_filename,
            status: "matched",
            result: res.data,
          });
          totalMatchedWon += res.data.matched_won_count;
          totalWonValue += parseMoney(res.data.total_won_value);
          latestWinnerCount = res.data.winners_by_customer.length;
        } catch (err) {
          failedFiles.push(file);
          outcomes.push({
            filename: file.name,
            status: "failed",
            error: getErrorMessage(err),
          });
          if (wonFiles.length === 1) {
            setMatchError(err);
          }
        }
      }

      setLastMatchOutcomes(outcomes);
      setWonFiles(failedFiles);

      const succeededCount = outcomes.length - failedFiles.length;
      if (succeededCount > 0) {
        setReloadTick((t) => t + 1);
      }

      if (failedFiles.length === 0) {
        toast({
          variant: "success",
          title:
            succeededCount === 1
              ? `Matched ${totalMatchedWon} won listing(s)`
              : `Matched ${totalMatchedWon} won listing(s) across ${succeededCount} files`,
          description: `Identified ${latestWinnerCount} winning customer(s) totaling ${formatUsd(totalWonValue)}.`,
        });
      } else if (succeededCount > 0) {
        toast({
          variant: "warning",
          title: `Processed ${succeededCount} of ${outcomes.length} win files`,
          description: `${failedFiles.length} file(s) failed and remain queued below for review.`,
        });
      } else if (wonFiles.length > 1) {
        toast({
          variant: "destructive",
          title: `Could not match ${failedFiles.length} win file(s)`,
          description: "Review the error shown for each file below.",
        });
      }
    } finally {
      setMatchProgress(null);
      setIsMatching(false);
    }
  }

  if (isLoadingInitial) {
    return <PageSkeleton />;
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Verizon Won-Bids & Winner Attribution"
        description="Upload Verizon's returned Won-Bids file to automatically match every won Listing Id against your permanent highest-bid snapshots, identify individual customer winners, and export per-customer winner sheets."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {selectedAuctionId && selectedBatchId && winners.length > 0 ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  leftIcon={<Download className="h-4 w-4" />}
                  onClick={() =>
                    resultsApi.downloadAuctionWinners(
                      selectedAuctionId,
                      "auction_all_winners_internal.xlsx",
                      "xlsx",
                      undefined,
                      "internal",
                      selectedBatchId,
                    )
                  }
                >
                  Admin Margin Report (.xlsx)
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="h-4 w-4" />}
                  onClick={() =>
                    resultsApi.downloadAuctionWinners(
                      selectedAuctionId,
                      "auction_all_winners.xlsx",
                      "xlsx",
                      undefined,
                      "customer",
                      selectedBatchId,
                    )
                  }
                >
                  All Winners Clean (.xlsx)
                </Button>
              </>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              leftIcon={<RefreshCw className="h-4 w-4" />}
              onClick={() => setReloadTick((t) => t + 1)}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {/* Upload Verizon Won-Bids Matcher */}
      <form onSubmit={handleMatchWonBids} className="space-y-5 bg-muted p-5">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-primary" />
          <div>
            <h2 className="text-base font-semibold text-foreground">
              Match Verizon Returned Won-Bids Files
            </h2>
            <p className="text-xs text-muted-foreground">
              Upload one or multiple Verizon won lots spreadsheets (containing{" "}
              <code className="font-mono">Listing Id</code> and optional won
              price). Each file is reconciled against your locked highest-bid
              snapshots in the chosen batch.
            </p>
          </div>
        </div>

        {matchError ? <ApiErrorBanner error={matchError} /> : null}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <FormField id="results-auction" label="Target Auction" required>
            <Select
              id="results-auction"
              value={selectedAuctionId}
              placeholder="Select auction…"
              options={auctions.map((a) => ({
                value: a.id,
                label: a.title,
                description: `${a.status.toUpperCase()}${a.reference_code ? ` · ${a.reference_code}` : ""}`,
              }))}
              onValueChange={(next) => {
                if (next === selectedAuctionId) return;
                setBatches([]);
                setSelectedBatchId("");
                setAuctionExports([]);
                setWinners([]);
                setResults([]);
                setPagination(undefined);
                setSelectedAuctionId(next);
                setSelectedExportId("");
                setCustomerFilter("");
                setWonFiles([]);
                setLastMatchOutcomes([]);
                setMatchError(null);
                setPage(1);
              }}
            />
          </FormField>

          <FormField
            id="results-batch"
            label="Target Batch"
            required
            hint="Won-bids matching, winners, invoices, and results run strictly on this batch."
          >
            <Select
              id="results-batch"
              value={selectedBatchId}
              disabled={!selectedAuctionId || isLoadingBatches || batches.length === 0}
              placeholder={
                isLoadingBatches
                  ? "Loading batches…"
                  : batches.length === 0
                    ? "No batches in this auction"
                    : "Select batch…"
              }
              options={batches.map((b) => ({
                value: b.id,
                label: b.batch_name,
                description: `${b.status.toUpperCase()}${b.reference_code ? ` · ${b.reference_code}` : ""} · ${b.item_count.toLocaleString()} lots${b.batch_date ? ` · ${b.batch_date}` : ""}`,
              }))}
              onValueChange={(next) => {
                if (next === selectedBatchId) return;
                setAuctionExports([]);
                setWinners([]);
                setResults([]);
                setPagination(undefined);
                setSelectedBatchId(next);
                setSelectedExportId("");
                setCustomerFilter("");
                setWonFiles([]);
                setLastMatchOutcomes([]);
                setMatchError(null);
                setPage(1);
              }}
            />
          </FormField>

          <FormField
            id="results-snapshot"
            label="Highest-Bid Snapshot Reference"
            optional
            hint="Defaults automatically to the latest saved snapshot in the chosen batch."
          >
            <Select
              id="results-snapshot"
              value={selectedExportId}
              options={[
                {
                  value: "",
                  label: "Latest Saved Highest-Bid Snapshot (Recommended)",
                },
                ...auctionExports.map((e) => ({
                  value: e.id,
                  label: e.filename,
                  description: `${e.snapshot_count} snapshot rows · ${formatAuctionDateTime(e.created_at)}`,
                })),
              ]}
              onValueChange={setSelectedExportId}
            />
          </FormField>
        </div>

        <FileDropzone
          id="verizon-won-dropzone"
          multiple
          files={wonFiles}
          onFilesChange={(nextFiles) => {
            setWonFiles(nextFiles);
            setMatchError(null);
          }}
          disabled={isMatching || !selectedBatchId}
          title="Drop one or multiple Verizon returned Won-Bids Excel or CSV files"
          subtitle={
            selectedBatch
              ? `Matches Listing Id across all uploaded files strictly against batch “${selectedBatch.batch_name}”`
              : "Matches Listing Id against saved highest-bid snapshots and records winning customers"
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          {matchProgress ? (
            <p className="text-xs font-medium text-muted-foreground tabular-nums">
              Processing file {matchProgress.current} of {matchProgress.total}:{" "}
              <span className="font-mono text-foreground">
                {matchProgress.filename}
              </span>
            </p>
          ) : (
            <span />
          )}
          <Button
            type="submit"
            isLoading={isMatching}
            loadingText={
              matchProgress
                ? `Matching ${matchProgress.current}/${matchProgress.total}…`
                : "Matching Verizon winners…"
            }
            disabled={
              !selectedAuctionId || !selectedBatchId || wonFiles.length === 0
            }
            leftIcon={<Upload className="h-4 w-4" />}
          >
            {wonFiles.length > 1
              ? `Match Winners Across ${wonFiles.length} Files`
              : "Match Winners Automatically"}
          </Button>
        </div>

        {/* Immediate Multi-File Match Summary Banner */}
        {aggregatedMatch ? (
          <div className="space-y-4 bg-card p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                {aggregatedMatch.failedCount === 0 ? (
                  <CheckCircle2 className="h-4 w-4 text-success" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-warning" />
                )}
                <span>
                  {aggregatedMatch.totalFiles === 1
                    ? `Reconciled ${aggregatedMatch.outcomes[0].filename}`
                    : `Reconciled ${aggregatedMatch.succeededCount} of ${aggregatedMatch.totalFiles} Verizon win files`}
                </span>
              </div>
              <Badge variant="success">
                Total Won Value: {formatUsd(aggregatedMatch.wonValue)}
              </Badge>
            </div>

            {aggregatedMatch.succeededCount > 0 ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Matched Won
                  </p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-success">
                    {aggregatedMatch.matchedWon}
                  </p>
                </div>
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Lost to a higher bid
                  </p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-foreground">
                    {aggregatedMatch.lost}
                  </p>
                </div>
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Newly missing from file
                  </p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-foreground">
                    {aggregatedMatch.notAwarded}
                  </p>
                </div>
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Needs review
                  </p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-warning">
                    {aggregatedMatch.review}
                  </p>
                </div>
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Verizon Award Cost
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-foreground">
                    {formatUsd(aggregatedMatch.verizonCost)}
                  </p>
                </div>
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Commission Added Back
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-success">
                    +{formatUsd(aggregatedMatch.deductionAddedBack)}
                  </p>
                </div>
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Bidders Pay
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-bold tabular-nums text-primary">
                    {formatUsd(aggregatedMatch.wonValue)}
                  </p>
                </div>
                <div className="bg-muted p-2.5">
                  <p className="text-[10px] uppercase text-muted-foreground">
                    Unmatched IDs
                  </p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-destructive">
                    {aggregatedMatch.unmatched}
                  </p>
                </div>
              </div>
            ) : null}

            {/* Per-file reconciliation breakdown */}
            {aggregatedMatch.totalFiles > 1 || aggregatedMatch.failedCount > 0 ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Per-File Results
                </p>
                <div className="space-y-1.5">
                  {aggregatedMatch.outcomes.map((item, idx) => (
                    <div
                      key={`${item.filename}-${idx}`}
                      className={`flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between ${
                        item.status === "failed"
                          ? "bg-destructive-soft"
                          : "bg-muted"
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {item.status === "failed" ? (
                          <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
                        ) : (
                          <FileSpreadsheet className="h-4 w-4 shrink-0 text-primary" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate font-mono font-semibold text-foreground">
                            {item.filename}
                          </p>
                          {item.error ? (
                            <p className="text-destructive">{item.error}</p>
                          ) : null}
                        </div>
                      </div>
                      {item.result ? (
                        <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                          <Badge variant="success">
                            {item.result.matched_won_count} won
                          </Badge>
                          <Badge variant="secondary">
                            {item.result.lost_count +
                              item.result.not_awarded_count}{" "}
                            lost
                          </Badge>
                          {item.result.review_count > 0 ? (
                            <Badge variant="warning">
                              {item.result.review_count} review
                            </Badge>
                          ) : null}
                          {item.result.unmatched_count > 0 ? (
                            <Badge variant="destructive">
                              {item.result.unmatched_count} unmatched
                            </Badge>
                          ) : null}
                          <span className="font-mono font-semibold text-primary">
                            {formatUsd(item.result.total_won_value)}
                          </span>
                        </div>
                      ) : (
                        <Badge variant="destructive">Failed</Badge>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {aggregatedMatch.review > 0 ? (
              <Alert variant="warning">
                <AlertTitle className="flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4" />
                  <span>
                    {aggregatedMatch.review} lot(s) came back below your price
                  </span>
                </AlertTitle>
                <AlertDescription>
                  Filter the list below by “Needs review” and mark each one won
                  or lost.
                </AlertDescription>
              </Alert>
            ) : null}

            {aggregatedMatch.unmatchedSamples.length > 0 ? (
              <Alert variant="warning">
                <AlertTitle className="flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4" />
                  <span>
                    {aggregatedMatch.unmatched} Unmatched Listing ID(s)
                  </span>
                </AlertTitle>
                <AlertDescription>
                  {aggregatedMatch.unmatchedSamples
                    .slice(0, 6)
                    .map((u) =>
                      aggregatedMatch.totalFiles > 1
                        ? `${u.filename} Row #${u.row_number} (${u.listing_id ?? "blank"})`
                        : `Row #${u.row_number} (${u.listing_id ?? "blank"})`,
                    )
                    .join(", ")}
                  {aggregatedMatch.unmatched > 6 ? "…" : ""}
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </form>

      {/* Per-Customer Winners Breakdown */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold tracking-[-0.015em] text-foreground">
              Individual Winning Customers ({winners.length})
            </h2>
            <p className="text-xs text-muted-foreground">
              Click any customer to filter their won lots below or download
              their dedicated won-bids spreadsheet.
            </p>
          </div>
          {customerFilter ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setCustomerFilter("")}
            >
              Show All Customers
            </Button>
          ) : null}
        </div>

        <SmoothReveal
          isLoading={isLoadingWinners}
          skeleton={
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-32 w-full" />
              <Skeleton className="h-32 w-full" />
            </div>
          }
        >
          {winners.length === 0 ? (
            <EmptyState
              icon={<Award className="h-5 w-5" />}
              title="No won bids recorded for this auction yet"
              description="Upload Verizon's returned Won-Bids sheet above to automatically map every won Listing Id to its winning customer."
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {winners.map((w) => {
                const isSelected = customerFilter === w.customer_id;
                return (
                  <div
                    key={w.customer_id}
                    className={`flex flex-col justify-between gap-3 p-4 ${
                      isSelected ? "bg-primary-soft" : "bg-muted"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-sm font-bold text-foreground">
                          {w.username}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {w.full_name}
                          {w.company_name ? ` · ${w.company_name}` : ""}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {w.email || "Offline bidder"}
                        </p>
                      </div>
                      <Badge variant="success">{w.won_listings} won</Badge>
                    </div>

                    <div className="grid grid-cols-3 gap-2 bg-card p-2.5 text-xs">
                      <div>
                        <p className="text-[10px] uppercase text-muted-foreground">
                          Won Units
                        </p>
                        <p className="mt-0.5 font-mono font-semibold tabular-nums">
                          {w.total_units.toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-muted-foreground">
                          Customer Total
                        </p>
                        <p className="mt-0.5 font-mono font-semibold tabular-nums text-primary">
                          {formatUsd(w.total_won_value)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-muted-foreground">
                          Commission
                        </p>
                        <p className="mt-0.5 font-mono font-semibold tabular-nums text-success">
                          +{formatUsd(w.margin_total)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant={isSelected ? "default" : "secondary"}
                        size="sm"
                        onClick={() => {
                          setCustomerFilter(isSelected ? "" : w.customer_id);
                          setPage(1);
                        }}
                      >
                        {isSelected ? "Filtered" : "View Lots"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() =>
                          resultsApi.downloadAuctionWinners(
                            selectedAuctionId,
                            `won_${w.username}.xlsx`,
                            "xlsx",
                            w.customer_id,
                            "customer",
                            selectedBatchId || undefined,
                          )
                        }
                      >
                        Customer Excel
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        leftIcon={<Download className="h-3.5 w-3.5" />}
                        onClick={() =>
                          resultsApi.downloadAuctionWinners(
                            selectedAuctionId,
                            `won_${w.username}.csv`,
                            "csv",
                            w.customer_id,
                            "customer",
                            selectedBatchId || undefined,
                          )
                        }
                      >
                        CSV
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SmoothReveal>
      </section>

      {selectedAuctionId && selectedBatchId ? (
        <AwardInvoicesPanel
          auctionId={selectedAuctionId}
          auctionBatchId={selectedBatchId}
          reloadTick={reloadTick}
        />
      ) : null}

      {/* Persisted Results Table */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-[-0.015em] text-foreground">
              Results by Lot
            </h2>
            <p className="text-xs text-muted-foreground">
              Every lot matched back to its bidder. Edit a lot to correct its
              result.
            </p>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <div className="w-full sm:w-44">
              <Select
                value={outcomeFilter}
                ariaLabel="Filter by result"
                options={[
                  { value: "won", label: "Won" },
                  { value: "lost", label: "Lost" },
                  { value: "pending", label: "Needs review" },
                  { value: "", label: "All results" },
                ]}
                onValueChange={(next) => {
                  setOutcomeFilter(next as OutcomeStatus | "");
                  setPage(1);
                }}
              />
            </div>
            <div className="w-full sm:w-72">
              <Input
                value={searchInput}
                sanitizer="search"
                clearable
                leftAddon={<Search className="h-3.5 w-3.5" />}
                placeholder="Search Listing Id, Sales Customer, description…"
                onValueChange={setSearchInput}
              />
            </div>
          </div>
        </div>

        {resultsError ? <ApiErrorBanner error={resultsError} /> : null}

        <DataTableShell
          isLoading={isLoadingResults}
          isEmpty={results.length === 0}
          pagination={pagination}
          onPageChange={setPage}
          emptyTitle="No matched results to display"
          emptyDescription="Reconciled Verizon won listings will appear here."
        >
          <table className="w-full min-w-[1140px] text-left text-xs">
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
                <th className="whitespace-nowrap px-3 py-3">Sales Customer</th>
                <th className="whitespace-nowrap px-3 py-3">Result</th>
                <th className="whitespace-nowrap px-3 py-3 text-right">
                  Commission
                </th>
                <th className="px-3 py-3" aria-label="Edit" />
              </tr>
            </thead>
            <tbody>
              {results.map((row, idx) => (
                <tr
                  key={row.id}
                  className={idx % 2 === 0 ? "bg-card" : "bg-muted"}
                >
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <p className="font-mono font-semibold text-foreground">
                      {row.source_item_id}
                    </p>
                    {row.original_filename ? (
                      <p className="font-mono text-[10px] text-muted-foreground">
                        {row.original_filename}
                      </p>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {row.cells["OEM"] ?? row.category ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px]">
                    {row.cells["SKU"] ?? "—"}
                  </td>
                  <td
                    className="max-w-[200px] truncate px-3 py-2.5"
                    title={row.description ?? ""}
                  >
                    {row.cells["Description"] ?? row.description ?? "—"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {row.cells["Disposition"] ?? row.grade ?? "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    {row.quantity}
                  </td>
                  <td className="whitespace-nowrap bg-primary-soft px-3 py-2.5 text-right font-mono tabular-nums">
                    <p className="font-bold text-primary">
                      {formatUsd(row.final_price)}
                    </p>
                    {row.applied_deduction &&
                    Number.parseFloat(row.applied_deduction) > 0 ? (
                      <p className="text-[10px] text-muted-foreground">
                        Award {formatUsd(row.verizon_award_price)} ·{" "}
                        <span className="text-success">
                          +{formatUsd(row.applied_deduction)}
                        </span>
                      </p>
                    ) : row.extended_total ? (
                      <p className="text-[10px] text-muted-foreground">
                        Total {formatUsd(row.extended_total)}
                      </p>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-muted-foreground">
                    {row.cells["Code"]?.trim() || "N/A"}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    {row.winning_username ? (
                      <div>
                        <p className="font-mono font-semibold text-foreground">
                          {row.winning_username}
                        </p>
                        {row.winning_full_name ? (
                          <p className="text-[10px] text-muted-foreground">
                            {row.winning_full_name}
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">Unassigned</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <Badge
                      variant={
                        OUTCOME_BADGES[row.outcome_status]?.variant ??
                        "secondary"
                      }
                    >
                      {OUTCOME_BADGES[row.outcome_status]?.label ??
                        row.outcome_status}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-success">
                    {row.margin_total && Number.parseFloat(row.margin_total) > 0
                      ? `+${formatUsd(row.margin_total)}`
                      : "—"}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!row.winning_customer_id}
                      aria-label={`Edit result for ${row.source_item_id}`}
                      onClick={() => setEditingResult(row)}
                    >
                      Edit
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTableShell>
      </section>

      <EditOutcomeDialog
        result={editingResult}
        onClose={() => setEditingResult(null)}
        onSaved={() => setReloadTick((t) => t + 1)}
      />
    </div>
  );
}

export default function AdminResultsPage() {
  return (
    <React.Suspense fallback={<PageSkeleton />}>
      <AdminResultsConsole />
    </React.Suspense>
  );
}
