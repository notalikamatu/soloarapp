"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Layers,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Trash2,
  Upload,
} from "lucide-react";

import { formatAuctionDateCompact } from "@/components/admin/auctions/auction-ui-helpers";
import {
  BulkPublishDialog,
  ExtractWorksheetsDialog,
} from "@/components/admin/imports/bulk-publish-dialogs";
import { ColumnMappingPanel } from "@/components/admin/imports/column-mapping-panel";
import { ImportErrorsPanel } from "@/components/admin/imports/import-errors-panel";
import { SpreadsheetEditor } from "@/components/admin/imports/spreadsheet-editor";
import { ApiErrorBanner } from "@/components/forms/api-error-banner";
import { FormField } from "@/components/forms/form-field";
import { PageHeader } from "@/components/layout/page-header";
import { FadeIn } from "@/components/motion/motion-primitives";
import { DataTableShell } from "@/components/tables/data-table-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import {
  DropdownMenu,
  type DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Input } from "@/components/ui/input";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { Select } from "@/components/ui/select";
import { Tabs } from "@/components/ui/tabs";
import { useToast } from "@/components/ui/toast";
import { getErrorMessage } from "@/lib/api";
import { auctionsApi } from "@/lib/auctions";
import { importsApi, type ImportRowFilter } from "@/lib/imports";
import type { PaginationMeta } from "@/types/api";
import type {
  AuctionBatchRecord,
  AuctionRecord,
  BulkConfirmImportsOutcome,
  ImportRecord,
  ImportStatus,
} from "@/types/domain";

function importStatusVariant(status: ImportStatus) {
  switch (status) {
    case "PUBLISHED":
      return "success" as const;
    case "READY_FOR_REVIEW":
      return "info" as const;
    case "FAILED":
      return "destructive" as const;
    default:
      return "warning" as const;
  }
}

function importStatusLabel(status: ImportStatus): string {
  switch (status) {
    case "UPLOADED":
      return "Uploaded";
    case "VALIDATING":
      return "Validating";
    case "PROCESSING":
      return "Processing";
    case "READY_FOR_REVIEW":
      return "Ready for Review";
    case "PUBLISHED":
      return "Published";
    case "FAILED":
      return "Failed";
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type StudioTab = "editor" | "mapping" | "errors";

function AdminImportsContent() {
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const initialAuctionId = searchParams.get("auction_id") ?? "";

  // Auctions & batches for upload selector
  const [auctions, setAuctions] = React.useState<AuctionRecord[]>([]);
  const [selectedAuctionId, setSelectedAuctionId] =
    React.useState(initialAuctionId);
  const [batches, setBatches] = React.useState<AuctionBatchRecord[]>([]);
  const [selectedBatchId, setSelectedBatchId] = React.useState("");
  const [uploadFiles, setUploadFiles] = React.useState<File[]>([]);
  const [uploadError, setUploadError] = React.useState<unknown>(null);
  const [isUploading, setIsUploading] = React.useState(false);
  const [uploadMode, setUploadMode] = React.useState<"review" | "publish">(
    "review",
  );

  // Multi-select & bulk publish state
  const [selectedImportMap, setSelectedImportMap] = React.useState<
    Record<string, ImportRecord>
  >({});
  const [bulkPublishOpen, setBulkPublishOpen] = React.useState(false);
  const [bulkPublishNonce, setBulkPublishNonce] = React.useState(0);
  const [bulkPublishOutcome, setBulkPublishOutcome] =
    React.useState<BulkConfirmImportsOutcome | null>(null);
  const [extractTarget, setExtractTarget] = React.useState<ImportRecord | null>(
    null,
  );

  // Quick add batch modal inside Upload panel
  const [quickBatchOpen, setQuickBatchOpen] = React.useState(false);
  const [quickBatchName, setQuickBatchName] = React.useState("");
  const [quickBatchRefCode, setQuickBatchRefCode] = React.useState("");
  const [isCreatingBatch, setIsCreatingBatch] = React.useState(false);

  // Imports list state
  const [importsList, setImportsList] = React.useState<ImportRecord[]>([]);
  const [pagination, setPagination] = React.useState<
    PaginationMeta | undefined
  >(undefined);
  const [page, setPage] = React.useState(1);
  const [statusFilter, setStatusFilter] = React.useState<ImportStatus | "">("");
  const [searchInput, setSearchInput] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [isLoadingList, setIsLoadingList] = React.useState(true);
  const [listError, setListError] = React.useState<unknown>(null);
  const [reloadTick, setReloadTick] = React.useState(0);

  // Active Import Studio state
  const [activeImport, setActiveImport] = React.useState<ImportRecord | null>(
    null,
  );
  const [studioTab, setStudioTab] = React.useState<StudioTab>("editor");
  const [editorFilterKey, setEditorFilterKey] = React.useState<{
    filter: ImportRowFilter;
    nonce: number;
  }>({ filter: "all", nonce: 0 });
  const [isSwitchingSheet, setIsSwitchingSheet] = React.useState(false);
  const [isRevalidating, setIsRevalidating] = React.useState(false);

  // Confirm & Persist Dialog
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [skipErrorRows, setSkipErrorRows] = React.useState(false);
  const [publishImmediately, setPublishImmediately] = React.useState(true);
  const [confirmError, setConfirmError] = React.useState<unknown>(null);
  const [isConfirming, setIsConfirming] = React.useState(false);

  // Delete unconfirmed import Dialog
  const [deleteTarget, setDeleteTarget] = React.useState<ImportRecord | null>(
    null,
  );
  const [isDeleting, setIsDeleting] = React.useState(false);

  React.useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Load auctions for upload selector
  React.useEffect(() => {
    const controller = new AbortController();
    auctionsApi
      .list({ per_page: 100, sort_by: "created_at", sort_dir: "desc" }, controller.signal)
      .then((res) => {
        const openAuctions = res.data.filter(
          (a) => a.status === "draft" || a.status === "published",
        );
        setAuctions(openAuctions);
        if (!selectedAuctionId && openAuctions.length > 0) {
          setSelectedAuctionId(openAuctions[0].id);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [selectedAuctionId]);

  // Load batches for currently selected upload auction
  React.useEffect(() => {
    if (!selectedAuctionId) return;
    const controller = new AbortController();
    auctionsApi
      .listBatches(selectedAuctionId, controller.signal)
      .then((res) => {
        const openBatches = res.data.filter(
          (b) => b.status !== "closed" && b.status !== "archived",
        );
        setBatches(openBatches);
        setSelectedBatchId((prev) =>
          openBatches.some((b) => b.id === prev)
            ? prev
            : (openBatches[0]?.id ?? ""),
        );
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setBatches([]);
          setSelectedBatchId("");
        }
      });
    return () => controller.abort();
  }, [selectedAuctionId, reloadTick]);

  // Load paginated imports history
  React.useEffect(() => {
    const controller = new AbortController();
    importsApi
      .list(
        {
          page,
          per_page: 15,
          status: statusFilter,
          search: debouncedSearch || undefined,
        },
        controller.signal,
      )
      .then((res) => {
        setImportsList(res.data);
        setPagination(res.pagination);
        setListError(null);
        setSelectedImportMap((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const item of res.data) {
            if (next[item.id]) {
              if (item.status === "PUBLISHED") {
                delete next[item.id];
                changed = true;
              } else {
                next[item.id] = item;
                changed = true;
              }
            }
          }
          return changed ? next : prev;
        });
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setListError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingList(false);
        }
      });

    return () => controller.abort();
  }, [page, statusFilter, debouncedSearch, reloadTick]);

  async function handleQuickCreateBatch(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedAuctionId || quickBatchName.trim().length < 2) return;
    setIsCreatingBatch(true);
    try {
      const res = await auctionsApi.createBatch(selectedAuctionId, {
        batch_name: quickBatchName.trim(),
        reference_code: quickBatchRefCode.trim() || undefined,
      });
      setBatches([res.data]);
      setSelectedBatchId(res.data.id);
      setQuickBatchName("");
      setQuickBatchRefCode("");
      setQuickBatchOpen(false);
      setReloadTick((t) => t + 1);
      toast({
        variant: "success",
        title: "New batch created",
        description: `Selected "${res.data.batch_name}" for upload. Any previous open batch was automatically closed.`,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Could not create batch",
        description: getErrorMessage(err),
      });
    } finally {
      setIsCreatingBatch(false);
    }
  }

  const selectedImports = React.useMemo(
    () =>
      Object.values(selectedImportMap).filter(
        (item) => item.status !== "PUBLISHED",
      ),
    [selectedImportMap],
  );

  const pageUnpublishedImports = React.useMemo(
    () => importsList.filter((item) => item.status !== "PUBLISHED"),
    [importsList],
  );

  const allPageUnpublishedSelected =
    pageUnpublishedImports.length > 0 &&
    pageUnpublishedImports.every((item) => Boolean(selectedImportMap[item.id]));

  const somePageUnpublishedSelected =
    !allPageUnpublishedSelected &&
    pageUnpublishedImports.some((item) => Boolean(selectedImportMap[item.id]));

  function toggleImportSelection(record: ImportRecord, checked: boolean) {
    if (record.status === "PUBLISHED") return;
    setSelectedImportMap((prev) => {
      const next = { ...prev };
      if (checked) {
        next[record.id] = record;
      } else {
        delete next[record.id];
      }
      return next;
    });
  }

  function toggleAllOnPage(checked: boolean) {
    setSelectedImportMap((prev) => {
      const next = { ...prev };
      for (const item of pageUnpublishedImports) {
        if (checked) {
          next[item.id] = item;
        } else {
          delete next[item.id];
        }
      }
      return next;
    });
  }

  function openBulkPublishDialog(
    initialOutcome: BulkConfirmImportsOutcome | null = null,
  ) {
    setBulkPublishOutcome(initialOutcome);
    setBulkPublishNonce((n) => n + 1);
    setBulkPublishOpen(true);
  }

  async function executeUpload(publishImmediatelyAfterUpload: boolean) {
    setUploadError(null);

    if (!selectedBatchId || uploadFiles.length === 0) {
      toast({
        variant: "destructive",
        title: "Select batch and spreadsheet file(s)",
        description:
          "Choose a target auction batch and one or more Verizon Excel (.xlsx, .xls) or CSV (.csv) files.",
      });
      return;
    }

    setUploadMode(publishImmediatelyAfterUpload ? "publish" : "review");
    setIsUploading(true);
    const uploaded: ImportRecord[] = [];
    try {
      for (const candidate of uploadFiles) {
        const res = await importsApi.upload({
          auction_batch_id: selectedBatchId,
          file: candidate,
        });
        uploaded.push(res.data);
      }

      setUploadFiles([]);

      if (publishImmediatelyAfterUpload && uploaded.length > 0) {
        const bulkRes = await importsApi.bulkConfirm({
          import_ids: uploaded.map((item) => item.id),
          skip_error_rows: false,
          publish_immediately: true,
        });
        const outcome = bulkRes.data;
        setReloadTick((t) => t + 1);

        const failedIds = new Set(
          outcome.results.filter((r) => !r.success).map((r) => r.import_id),
        );
        if (failedIds.size > 0) {
          const failedMap: Record<string, ImportRecord> = {};
          for (const item of uploaded) {
            if (failedIds.has(item.id)) {
              failedMap[item.id] = item;
            }
          }
          setSelectedImportMap((prev) => ({ ...prev, ...failedMap }));
          openBulkPublishDialog(outcome);
        }

        toast({
          variant:
            outcome.failed_count === 0
              ? "success"
              : outcome.published_count > 0
                ? "info"
                : "destructive",
          title:
            outcome.failed_count === 0
              ? `Uploaded & published ${outcome.published_count} sheet${outcome.published_count === 1 ? "" : "s"}`
              : `Published ${outcome.published_count} of ${outcome.total_requested} uploaded sheets`,
          description: outcome.message,
        });
        return;
      }

      setReloadTick((t) => t + 1);

      if (uploaded.length === 1) {
        const first = uploaded[0];
        setActiveImport(first);
        setStudioTab("editor");
        setEditorFilterKey((prev) => ({ filter: "all", nonce: prev.nonce + 1 }));
        toast({
          variant: "success",
          title: "Spreadsheet uploaded & parsed",
          description: `${first.original_filename}: ${first.total_rows} active rows (${first.valid_rows} valid, ${first.error_rows} errors).`,
        });
      } else {
        const nextSelected: Record<string, ImportRecord> = {};
        for (const item of uploaded) {
          nextSelected[item.id] = item;
        }
        setSelectedImportMap((prev) => ({ ...prev, ...nextSelected }));
        const totalRows = uploaded.reduce(
          (acc, item) => acc + item.total_rows,
          0,
        );
        const totalErrors = uploaded.reduce(
          (acc, item) => acc + item.error_rows,
          0,
        );
        toast({
          variant: "success",
          title: `Uploaded ${uploaded.length} bid sheets`,
          description: `${totalRows.toLocaleString()} rows parsed (${totalErrors} error(s)). All ${uploaded.length} sheets are selected below — click "Publish Selected" to publish at a go.`,
        });
      }
    } catch (err) {
      if (uploaded.length > 0) {
        setReloadTick((t) => t + 1);
      }
      setUploadError(err);
    } finally {
      setIsUploading(false);
    }
  }

  function handleUpload(event: React.FormEvent) {
    event.preventDefault();
    void executeUpload(false);
  }

  async function handleSwitchWorksheet(sheetName: string) {
    if (!activeImport || sheetName === activeImport.worksheet_name) return;
    setIsSwitchingSheet(true);
    try {
      const res = await importsApi.switchWorksheet(activeImport.id, sheetName);
      setActiveImport(res.data);
      setReloadTick((t) => t + 1);
      toast({
        variant: "info",
        title: `Switched to worksheet "${sheetName}"`,
        description: `Parsed ${res.data.total_rows} rows and updated column mapping.`,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Could not switch worksheet",
        description: getErrorMessage(err),
      });
    } finally {
      setIsSwitchingSheet(false);
    }
  }

  async function handleRevalidate() {
    if (!activeImport) return;
    setIsRevalidating(true);
    try {
      const res = await importsApi.revalidate(activeImport.id);
      setActiveImport(res.data);
      setReloadTick((t) => t + 1);
      toast({
        variant: "info",
        title: "Validation refreshed",
        description: `${res.data.valid_rows} valid, ${res.data.error_rows} error(s).`,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Validation failed",
        description: getErrorMessage(err),
      });
    } finally {
      setIsRevalidating(false);
    }
  }

  async function handleConfirmImport() {
    if (!activeImport) return;
    setConfirmError(null);
    setIsConfirming(true);
    try {
      const res = await importsApi.confirm(activeImport.id, {
        skip_error_rows: skipErrorRows,
        publish_immediately: publishImmediately,
      });
      setActiveImport(res.data.import);
      setConfirmOpen(false);
      setReloadTick((t) => t + 1);
      toast({
        variant: "success",
        title: "Inventory persisted",
        description: res.data.message,
      });
    } catch (err) {
      setConfirmError(err);
    } finally {
      setIsConfirming(false);
    }
  }

  async function handleDeleteImport() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      await importsApi.delete(deleteTarget.id);
      if (activeImport?.id === deleteTarget.id) {
        setActiveImport(null);
      }
      setSelectedImportMap((prev) => {
        if (!prev[deleteTarget.id]) return prev;
        const next = { ...prev };
        delete next[deleteTarget.id];
        return next;
      });
      setDeleteTarget(null);
      setReloadTick((t) => t + 1);
      toast({
        variant: "success",
        title: "Import deleted",
        description: `"${deleteTarget.original_filename}" removed.`,
      });
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Could not delete import",
        description: getErrorMessage(err),
      });
    } finally {
      setIsDeleting(false);
    }
  }

  function buildConversionItems(record: ImportRecord): DropdownMenuItem[] {
    const stem = record.original_filename.replace(/\.[^.]+$/, "");
    const safeDownload = async (fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (err) {
        toast({
          variant: "destructive",
          title: "Download failed",
          description: getErrorMessage(err),
        });
      }
    };

    return [
      {
        id: "bid-sheet-xlsx",
        label: "Bid Sheet for Bidders → Excel (.xlsx)",
        icon: <FileSpreadsheet className="h-4 w-4" />,
        onSelect: () =>
          void safeDownload(() =>
            importsApi.exportConverted(record.id, "xlsx", "bid_sheet", stem),
          ),
      },
      {
        id: "working-xlsx",
        dividerBefore: true,
        label: "Convert Working Sheet → Excel (.xlsx)",
        icon: <FileSpreadsheet className="h-4 w-4" />,
        onSelect: () =>
          void safeDownload(() =>
            importsApi.exportConverted(record.id, "xlsx", "working", stem),
          ),
      },
      {
        id: "working-csv",
        label: "Convert Working Sheet → CSV (.csv)",
        icon: <Download className="h-4 w-4" />,
        onSelect: () =>
          void safeDownload(() =>
            importsApi.exportConverted(record.id, "csv", "working", stem),
          ),
      },
      {
        id: "original-xlsx",
        label: "Convert Original Content → Excel (.xlsx)",
        icon: <FileSpreadsheet className="h-4 w-4" />,
        dividerBefore: true,
        onSelect: () =>
          void safeDownload(() =>
            importsApi.exportConverted(record.id, "xlsx", "original", stem),
          ),
      },
      {
        id: "original-csv",
        label: "Convert Original Content → CSV (.csv)",
        icon: <Download className="h-4 w-4" />,
        onSelect: () =>
          void safeDownload(() =>
            importsApi.exportConverted(record.id, "csv", "original", stem),
          ),
      },
      {
        id: "exact-original",
        label: "Download Exact Original File",
        icon: <FolderOpen className="h-4 w-4" />,
        dividerBefore: true,
        onSelect: () =>
          void safeDownload(() =>
            importsApi.downloadOriginal(record.id, record.original_filename),
          ),
      },
      {
        id: "errors-csv",
        label: "Download Validation Errors (.csv)",
        icon: <AlertTriangle className="h-4 w-4" />,
        disabled: record.error_rows === 0,
        onSelect: () =>
          void safeDownload(() => importsApi.downloadErrorsCsv(record.id, stem)),
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // VIEW A: FULL-CONTROL IMPORT STUDIO
  // ---------------------------------------------------------------------------
  if (activeImport) {
    const canConfirm = activeImport.status !== "PUBLISHED";
    const parentIsLive = activeImport.auction_status === "published";

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            leftIcon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => {
              setActiveImport(null);
              setReloadTick((t) => t + 1);
            }}
          >
            Back to Imports
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            {activeImport.available_worksheets.length > 1 ? (
              <>
                {canConfirm ? (
                  <div className="w-48">
                    <Select
                      value={activeImport.worksheet_name ?? ""}
                      disabled={isSwitchingSheet}
                      options={activeImport.available_worksheets.map((ws) => ({
                        value: ws,
                        label: `Sheet: ${ws}`,
                      }))}
                      onValueChange={handleSwitchWorksheet}
                      ariaLabel="Select workbook worksheet"
                    />
                  </div>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<Layers className="h-3.5 w-3.5" />}
                  onClick={() => setExtractTarget(activeImport)}
                >
                  Publish Multiple Sheets (
                  {activeImport.available_worksheets.length})
                </Button>
              </>
            ) : null}

            <DropdownMenu
              align="right"
              label="Convert & Download"
              items={buildConversionItems(activeImport)}
              trigger={
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  leftIcon={<Download className="h-3.5 w-3.5" />}
                >
                  Convert / Export
                </Button>
              }
            />

            {canConfirm ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  isLoading={isRevalidating}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={handleRevalidate}
                >
                  Re-Validate
                </Button>
                <Button
                  type="button"
                  size="sm"
                  leftIcon={<Rocket className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setConfirmError(null);
                    setSkipErrorRows(false);
                    setPublishImmediately(parentIsLive);
                    setConfirmOpen(true);
                  }}
                >
                  Confirm &amp; Import
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {/* Studio Header Metadata */}
        <div className="space-y-3 bg-muted p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-semibold tracking-[-0.02em] text-foreground">
                  {activeImport.original_filename}
                </h1>
                <Badge variant={importStatusVariant(activeImport.status)} dot>
                  {importStatusLabel(activeImport.status)}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {activeImport.auction_title} · Batch:{" "}
                <strong className="text-foreground">
                  {activeImport.batch_name}
                </strong>{" "}
                · Sheet:{" "}
                <span className="font-mono">
                  {activeImport.worksheet_name ?? "Default"}
                </span>{" "}
                · {formatBytes(activeImport.byte_size)}
              </p>
            </div>

            <div className="text-right text-[11px] font-mono text-muted-foreground">
              <p>SHA-256: {activeImport.sha256_checksum.slice(0, 16)}…</p>
              <p>Uploaded {formatAuctionDateCompact(activeImport.created_at)}</p>
            </div>
          </div>

          {activeImport.duplicate_file_warning ? (
            <Alert variant="warning">
              <AlertTitle>Duplicate file checksum detected</AlertTitle>
              <AlertDescription>
                A file with the exact same SHA-256 checksum was previously
                uploaded to this auction. Review duplicate row errors carefully
                before confirming.
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
            <div className="bg-card p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Active Rows
              </p>
              <p className="mt-1 text-xl font-semibold tabular-nums">
                {activeImport.total_rows.toLocaleString()}
              </p>
            </div>
            <div className="bg-card p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Valid Rows
              </p>
              <p className="mt-1 text-xl font-semibold tabular-nums text-success">
                {activeImport.valid_rows.toLocaleString()}
              </p>
            </div>
            <div className="bg-card p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Error Rows
              </p>
              <p
                className={
                  activeImport.error_rows > 0
                    ? "mt-1 text-xl font-semibold tabular-nums text-destructive"
                    : "mt-1 text-xl font-semibold tabular-nums text-foreground"
                }
              >
                {activeImport.error_rows.toLocaleString()}
              </p>
            </div>
            <div className="bg-card p-3.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Columns (Working / Orig)
              </p>
              <p className="mt-1 text-xl font-semibold tabular-nums">
                {activeImport.working_headers.length} /{" "}
                {activeImport.original_headers.length}
              </p>
            </div>
          </div>
        </div>

        <Tabs
          variant="underline"
          value={studioTab}
          onValueChange={(next) => setStudioTab(next as StudioTab)}
          options={[
            { value: "editor", label: "Spreadsheet Editor (Full Control)" },
            { value: "mapping", label: "Column Mapping & Preview" },
            {
              value: "errors",
              label: "Validation & Errors",
              count: activeImport.error_rows,
            },
          ]}
        />

        {studioTab === "editor" ? (
          <SpreadsheetEditor
            key={`${activeImport.id}-${editorFilterKey.nonce}`}
            importRecord={activeImport}
            initialFilter={editorFilterKey.filter}
            onImportUpdated={(updated) => {
              setActiveImport(updated);
              setImportsList((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
              );
            }}
          />
        ) : null}

        {studioTab === "mapping" ? (
          <ColumnMappingPanel
            importRecord={activeImport}
            onImportUpdated={(updated) => {
              setActiveImport(updated);
              setImportsList((prev) =>
                prev.map((item) => (item.id === updated.id ? updated : item)),
              );
            }}
          />
        ) : null}

        {studioTab === "errors" ? (
          <ImportErrorsPanel
            importRecord={activeImport}
            onJumpToEditorErrors={() => {
              setEditorFilterKey((prev) => ({
                filter: "errors",
                nonce: prev.nonce + 1,
              }));
              setStudioTab("editor");
            }}
          />
        ) : null}

        {/* Confirm & Persist Dialog */}
        <Dialog
          open={confirmOpen}
          onOpenChange={(next) => {
            if (!next && !isConfirming) setConfirmOpen(false);
          }}
          title="Confirm & Persist Auction Inventory"
          description={`Persist validated items from "${activeImport.original_filename}" into "${activeImport.batch_name}".`}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={isConfirming}
                onClick={() => setConfirmOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                isLoading={isConfirming}
                disabled={
                  activeImport.valid_rows === 0 ||
                  (activeImport.error_rows > 0 && !skipErrorRows)
                }
                leftIcon={<CheckCircle2 className="h-4 w-4" />}
                onClick={handleConfirmImport}
              >
                Persist {activeImport.valid_rows.toLocaleString()} Item
                {activeImport.valid_rows === 1 ? "" : "s"}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            {confirmError ? <ApiErrorBanner error={confirmError} /> : null}

            {activeImport.error_rows > 0 ? (
              <div className="space-y-3">
                <Alert variant="warning">
                  <AlertTitle>
                    {activeImport.error_rows} row(s) have validation errors
                  </AlertTitle>
                  <AlertDescription>
                    Invalid rows are never silently discarded. Fix or remove
                    them in the Spreadsheet Editor, or explicitly opt in below
                    to import only the {activeImport.valid_rows} valid row(s).
                  </AlertDescription>
                </Alert>
                <Checkbox
                  checked={skipErrorRows}
                  onCheckedChange={setSkipErrorRows}
                  label={`Skip ${activeImport.error_rows} invalid row(s) and import ${activeImport.valid_rows} valid row(s)`}
                />
              </div>
            ) : (
              <Alert variant="success">
                <AlertTitle>All active rows validated cleanly</AlertTitle>
                <AlertDescription>
                  {activeImport.valid_rows.toLocaleString()} normalized item(s)
                  and all custom column attributes are ready to persist into
                  PostgreSQL.
                </AlertDescription>
              </Alert>
            )}

            <Checkbox
              checked={publishImmediately}
              onCheckedChange={setPublishImmediately}
              label="Publish batch & imported items immediately"
              description={
                parentIsLive
                  ? "Parent auction is live — items will become immediately visible to authorized customers."
                  : "Parent auction is currently in Draft status; items will be staged as draft and go live when you publish the auction."
              }
            />
          </div>
        </Dialog>

        <ExtractWorksheetsDialog
          key={extractTarget?.id ?? "none"}
          target={extractTarget}
          onClose={() => setExtractTarget(null)}
          onCompleted={() => {
            setReloadTick((t) => t + 1);
            if (activeImport) {
              importsApi
                .get(activeImport.id)
                .then((res) => setActiveImport(res.data))
                .catch(() => {});
            }
          }}
        />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // VIEW B: UPLOAD HUB & IMPORT HISTORY
  // ---------------------------------------------------------------------------
  return (
    <div className="space-y-8">
      <PageHeader
        title="Excel & CSV Imports"
        description="Upload Verizon Excel (.xlsx, .xls) or CSV spreadsheets, retain untouched original files, edit columns & cells with full control, convert between Excel and CSV, and publish validated inventory."
        actions={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            leftIcon={<RefreshCw className="h-4 w-4" />}
            onClick={() => {
              setIsLoadingList(true);
              setReloadTick((t) => t + 1);
            }}
          >
            Refresh
          </Button>
        }
      />

      {/* Upload Workspace */}
      <form onSubmit={handleUpload} className="space-y-5 bg-muted p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold tracking-[-0.015em] text-foreground">
              Upload Spreadsheet to Auction Batch
            </h2>
            <p className="text-xs text-muted-foreground">
              Original uploaded content is stored immutably with SHA-256
              verification while you get a full interactive editor.
            </p>
          </div>
        </div>

        {uploadError ? <ApiErrorBanner error={uploadError} /> : null}

        <div className="grid gap-4 md:grid-cols-2">
          <FormField id="upload-auction" label="Target Auction" required>
            <Select
              id="upload-auction"
              value={selectedAuctionId}
              placeholder="Select a draft or published auction…"
              options={auctions.map((a) => ({
                value: a.id,
                label: a.title,
                description: `${a.status.toUpperCase()}${a.reference_code ? ` · ${a.reference_code}` : ""}`,
              }))}
              onValueChange={(next) => {
                setSelectedAuctionId(next);
                setSelectedBatchId("");
              }}
            />
          </FormField>

          <FormField
            id="upload-batch"
            label="Target Daily Batch"
            required
            hint={
              selectedAuctionId && batches.length === 0
                ? "Create a batch for this auction before uploading."
                : undefined
            }
          >
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <Select
                  id="upload-batch"
                  value={selectedBatchId}
                  disabled={!selectedAuctionId || batches.length === 0}
                  placeholder={
                    !selectedAuctionId
                      ? "Choose an auction first…"
                      : batches.length === 0
                        ? "No open batches yet"
                        : "Select daily batch…"
                  }
                  options={batches.map((b) => ({
                    value: b.id,
                    label: b.batch_name,
                    description: `${b.status}${b.reference_code ? ` · ${b.reference_code}` : ""} · ${b.item_count} existing items`,
                  }))}
                  onValueChange={setSelectedBatchId}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!selectedAuctionId}
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setQuickBatchOpen(true)}
              >
                New Batch
              </Button>
            </div>
          </FormField>
        </div>

        <FileDropzone
          id="import-file-dropzone"
          multiple
          files={uploadFiles}
          onFilesChange={(files) => {
            setUploadFiles(files);
            setUploadError(null);
          }}
          disabled={isUploading}
        />

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="submit"
            variant="secondary"
            isLoading={isUploading && uploadMode === "review"}
            loadingText={
              uploadFiles.length > 1
                ? `Uploading ${uploadFiles.length} sheets…`
                : "Parsing spreadsheet…"
            }
            disabled={
              isUploading || !selectedBatchId || uploadFiles.length === 0
            }
            leftIcon={<Upload className="h-4 w-4" />}
          >
            {uploadFiles.length > 1
              ? `Upload ${uploadFiles.length} Sheets for Review`
              : "Upload & Open Editor"}
          </Button>
          <Button
            type="button"
            isLoading={isUploading && uploadMode === "publish"}
            loadingText={
              uploadFiles.length > 1
                ? `Uploading & publishing ${uploadFiles.length} sheets…`
                : "Uploading & publishing…"
            }
            disabled={
              isUploading || !selectedBatchId || uploadFiles.length === 0
            }
            leftIcon={<Rocket className="h-4 w-4" />}
            onClick={() => void executeUpload(true)}
          >
            {uploadFiles.length > 1
              ? `Upload & Publish ${uploadFiles.length} Sheets`
              : "Upload & Publish"}
          </Button>
        </div>
      </form>

      {/* Import History */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            <h2 className="text-base font-semibold tracking-[-0.015em]">
              Import History &amp; Workspaces
            </h2>
          </div>

          {pageUnpublishedImports.length > 0 && !allPageUnpublishedSelected ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => toggleAllOnPage(true)}
            >
              Select All Unpublished ({pageUnpublishedImports.length})
            </Button>
          ) : null}
        </div>

        {selectedImports.length > 0 ? (
          <FadeIn className="flex flex-wrap items-center justify-between gap-3 bg-secondary p-4">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-foreground tabular-nums">
                {selectedImports.length} file
                {selectedImports.length === 1 ? "" : "s"} / sheet
                {selectedImports.length === 1 ? "" : "s"} selected for
                publishing
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {selectedImports
                  .reduce((sum, item) => sum + item.valid_rows, 0)
                  .toLocaleString()}{" "}
                valid rows ·{" "}
                <span
                  className={
                    selectedImports.some((item) => item.error_rows > 0)
                      ? "font-semibold text-destructive"
                      : "text-success"
                  }
                >
                  {selectedImports
                    .reduce((sum, item) => sum + item.error_rows, 0)
                    .toLocaleString()}{" "}
                  error(s)
                </span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSelectedImportMap({})}
              >
                Clear Selection
              </Button>
              <Button
                type="button"
                size="sm"
                leftIcon={<Rocket className="h-4 w-4" />}
                onClick={() => openBulkPublishDialog(null)}
              >
                Publish Selected ({selectedImports.length})
              </Button>
            </div>
          </FadeIn>
        ) : null}

        {listError ? <ApiErrorBanner error={listError} /> : null}

        <DataTableShell
          isLoading={isLoadingList}
          isEmpty={importsList.length === 0}
          pagination={pagination}
          onPageChange={(nextPage) => {
            setPage(nextPage);
            setIsLoadingList(true);
          }}
          emptyTitle="No spreadsheets uploaded yet"
          emptyDescription="Upload an Excel (.xlsx, .xls) or CSV file above to open the interactive editor, map columns, convert formats, and publish inventory."
          toolbar={
            <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="w-full sm:max-w-sm">
                <Input
                  value={searchInput}
                  sanitizer="search"
                  maxLength={120}
                  clearable
                  placeholder="Search filename, auction, or batch…"
                  leftAddon={
                    <Search className="h-4 w-4 text-muted-foreground" />
                  }
                  onValueChange={setSearchInput}
                />
              </div>

              <div className="w-full sm:w-52">
                <Select
                  value={statusFilter}
                  options={[
                    { value: "", label: "All import statuses" },
                    { value: "READY_FOR_REVIEW", label: "Ready for Review" },
                    { value: "PUBLISHED", label: "Published" },
                    { value: "FAILED", label: "Failed" },
                  ]}
                  onValueChange={(next) => {
                    setStatusFilter(next as ImportStatus | "");
                    setPage(1);
                    setIsLoadingList(true);
                  }}
                  ariaLabel="Filter by import status"
                />
              </div>
            </div>
          }
        >
          <div className="hidden md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="bg-muted text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="w-12 px-4 py-3">
                    {pageUnpublishedImports.length > 0 ? (
                      <Checkbox
                        checked={allPageUnpublishedSelected}
                        indeterminate={somePageUnpublishedSelected}
                        onCheckedChange={toggleAllOnPage}
                        className="min-h-0"
                      />
                    ) : null}
                  </th>
                  <th className="px-4 py-3">File &amp; Sheet</th>
                  <th className="px-4 py-3">Auction / Batch</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Rows (Valid / Err)</th>
                  <th className="px-4 py-3">Uploaded</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {importsList.map((record, idx) => {
                  const isPublished = record.status === "PUBLISHED";
                  const isSelected = Boolean(selectedImportMap[record.id]);
                  return (
                    <tr
                      key={record.id}
                      className={
                        isSelected
                          ? "bg-primary-soft transition-colors"
                          : idx % 2 === 0
                            ? "bg-card transition-colors hover:bg-secondary"
                            : "bg-muted transition-colors hover:bg-secondary"
                      }
                    >
                      <td className="w-12 px-4 py-3.5 align-top">
                        {isPublished ? (
                          <span
                            title="Already published"
                            className="inline-flex h-5 w-5 items-center justify-center text-success"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                          </span>
                        ) : (
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={(checked) =>
                              toggleImportSelection(record, checked)
                            }
                            className="min-h-0"
                          />
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveImport(record);
                            setStudioTab("editor");
                          }}
                          className="block text-left"
                        >
                          <p className="font-semibold text-foreground hover:text-primary">
                            {record.original_filename}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className="font-mono">
                              {record.worksheet_name ?? "Default"}
                            </span>
                            <span>· {formatBytes(record.byte_size)}</span>
                            <span>
                              · {record.working_headers.length} cols
                            </span>
                            {record.available_worksheets.length > 1 ? (
                              <Badge variant="info" className="text-[10px]">
                                {record.available_worksheets.length} sheets
                              </Badge>
                            ) : null}
                            {record.duplicate_file_warning ? (
                              <Badge variant="warning" className="text-[10px]">
                                Dup Checksum
                              </Badge>
                            ) : null}
                          </div>
                        </button>
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs">
                        <p className="font-medium text-foreground">
                          {record.auction_title}
                        </p>
                        <p className="mt-0.5 text-muted-foreground">
                          {record.batch_name}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 align-top">
                        <Badge
                          variant={importStatusVariant(record.status)}
                          dot
                        >
                          {importStatusLabel(record.status)}
                        </Badge>
                      </td>
                      <td className="px-4 py-3.5 text-right align-top text-xs tabular-nums">
                        <p className="font-semibold text-foreground">
                          {record.valid_rows.toLocaleString()} /{" "}
                          {record.total_rows.toLocaleString()}
                        </p>
                        {record.error_rows > 0 ? (
                          <p className="mt-0.5 font-medium text-destructive">
                            {record.error_rows.toLocaleString()} errors
                          </p>
                        ) : (
                          <p className="mt-0.5 text-success">0 errors</p>
                        )}
                      </td>
                      <td className="px-4 py-3.5 align-top text-xs tabular-nums text-muted-foreground">
                        <p>{formatAuctionDateCompact(record.created_at)}</p>
                        <p className="mt-0.5 truncate">
                          {record.created_by_email ?? "Admin"}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right align-top">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setActiveImport(record);
                              setStudioTab("editor");
                            }}
                          >
                            Open Studio
                          </Button>
                          <DropdownMenu
                            align="right"
                            label="Convert & Actions"
                            items={[
                              ...(record.available_worksheets.length > 1
                                ? [
                                    {
                                      id: "extract-worksheets",
                                      label: `Select & Publish Worksheets (${record.available_worksheets.length})`,
                                      icon: <Layers className="h-4 w-4" />,
                                      onSelect: () => setExtractTarget(record),
                                    },
                                  ]
                                : []),
                              ...buildConversionItems(record),
                              ...(!isPublished
                                ? [
                                    {
                                      id: "delete",
                                      label: "Delete Draft Import",
                                      icon: <Trash2 className="h-4 w-4" />,
                                      destructive: true,
                                      dividerBefore: true,
                                      onSelect: () => setDeleteTarget(record),
                                    },
                                  ]
                                : []),
                            ]}
                            trigger={
                              <button
                                type="button"
                                aria-label={`Actions for ${record.original_filename}`}
                                className="flex h-9 w-9 items-center justify-center bg-secondary text-foreground hover:bg-accent"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </button>
                            }
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards */}
          <div className="space-y-2 px-4 md:hidden">
            {importsList.map((record) => {
              const isPublished = record.status === "PUBLISHED";
              const isSelected = Boolean(selectedImportMap[record.id]);
              return (
                <div
                  key={record.id}
                  className={
                    isSelected
                      ? "space-y-3 bg-primary-soft p-4"
                      : "space-y-3 bg-muted p-4"
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2.5">
                      {!isPublished ? (
                        <Checkbox
                          checked={isSelected}
                          onCheckedChange={(checked) =>
                            toggleImportSelection(record, checked)
                          }
                          className="min-h-0 pt-0.5"
                        />
                      ) : null}
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">
                          {record.original_filename}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {record.auction_title} · {record.batch_name}
                        </p>
                      </div>
                    </div>
                    <Badge variant={importStatusVariant(record.status)} dot>
                      {importStatusLabel(record.status)}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-3 gap-2 bg-card p-2.5 text-center text-xs tabular-nums">
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        Rows
                      </p>
                      <p className="mt-0.5 font-semibold">
                        {record.total_rows}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        Valid
                      </p>
                      <p className="mt-0.5 font-semibold text-success">
                        {record.valid_rows}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase text-muted-foreground">
                        Errors
                      </p>
                      <p className="mt-0.5 font-semibold text-destructive">
                        {record.error_rows}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      className="flex-1"
                      onClick={() => {
                        setActiveImport(record);
                        setStudioTab("editor");
                      }}
                    >
                      Open Editor Studio
                    </Button>
                    {record.available_worksheets.length > 1 ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setExtractTarget(record)}
                        aria-label="Select multiple worksheets"
                      >
                        <Layers className="h-4 w-4" />
                      </Button>
                    ) : null}
                    <DropdownMenu
                      align="right"
                      label="Convert & Export"
                      items={buildConversionItems(record)}
                      trigger={
                        <Button type="button" variant="secondary" size="sm">
                          <Download className="h-4 w-4" />
                        </Button>
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </DataTableShell>
      </section>

      {/* Quick Create Batch Modal */}
      <Dialog
        open={quickBatchOpen}
        onOpenChange={setQuickBatchOpen}
        title="Create Daily Batch"
        description="Add a new batch inside the selected auction. Creating a new batch automatically closes any previous open batch so customers can only bid on this newest batch."
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={isCreatingBatch}
              onClick={() => setQuickBatchOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="quick-batch-form"
              isLoading={isCreatingBatch}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              Create Batch
            </Button>
          </>
        }
      >
        <form
          id="quick-batch-form"
          onSubmit={handleQuickCreateBatch}
          className="space-y-4"
        >
          <FormField id="quick-batch-name" label="Batch Name" required>
            <Input
              id="quick-batch-name"
              value={quickBatchName}
              sanitizer="text"
              maxLength={120}
              placeholder="Day 1 Verizon Intake"
              onValueChange={setQuickBatchName}
            />
          </FormField>
          <FormField
            id="quick-batch-ref"
            label="Reference Code"
            optional
            hint="Used when naming bid sheets, exports, winner files, and award invoices in this batch."
          >
            <Input
              id="quick-batch-ref"
              value={quickBatchRefCode}
              sanitizer="referenceCode"
              maxLength={64}
              placeholder="VZ-1230-B1"
              className="font-mono uppercase"
              onValueChange={setQuickBatchRefCode}
            />
          </FormField>
        </form>
      </Dialog>

      {/* Delete Unconfirmed Import Modal */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(next) => {
          if (!next && !isDeleting) setDeleteTarget(null);
        }}
        title="Delete Unconfirmed Import"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.original_filename}" and its working rows.`
            : undefined
        }
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              isLoading={isDeleting}
              leftIcon={<Trash2 className="h-4 w-4" />}
              onClick={handleDeleteImport}
            >
              Delete Import
            </Button>
          </>
        }
      >
        <Alert variant="destructive">
          <AlertTitle>Permanent workspace removal</AlertTitle>
          <AlertDescription>
            This unconfirmed import job and its edited working rows will be
            deleted. Confirmed/published imports cannot be deleted.
          </AlertDescription>
        </Alert>
      </Dialog>

      <BulkPublishDialog
        key={bulkPublishNonce}
        open={bulkPublishOpen}
        onOpenChange={(next) => {
          setBulkPublishOpen(next);
          if (!next) setBulkPublishOutcome(null);
        }}
        selectedImports={selectedImports}
        initialOutcome={bulkPublishOutcome}
        onCompleted={(outcome) => {
          const publishedIds = new Set(
            outcome.results.filter((r) => r.success).map((r) => r.import_id),
          );
          if (publishedIds.size > 0) {
            setSelectedImportMap((prev) => {
              const next = { ...prev };
              for (const id of publishedIds) {
                delete next[id];
              }
              return next;
            });
          }
          setReloadTick((t) => t + 1);
        }}
      />

      <ExtractWorksheetsDialog
        key={extractTarget?.id ?? "none"}
        target={extractTarget}
        onClose={() => setExtractTarget(null)}
        onCompleted={() => {
          setReloadTick((t) => t + 1);
        }}
      />
    </div>
  );
}

export default function AdminImportsPage() {
  return (
    <React.Suspense fallback={<PageSkeleton variant="table" />}>
      <AdminImportsContent />
    </React.Suspense>
  );
}
