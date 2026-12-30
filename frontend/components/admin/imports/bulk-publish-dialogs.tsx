"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  Rocket,
} from "lucide-react";

import { ApiErrorBanner } from "@/components/forms/api-error-banner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { importsApi } from "@/lib/imports";
import type {
  BulkConfirmImportsOutcome,
  ExtractWorksheetsOutcome,
  ImportRecord,
} from "@/types/domain";

export interface BulkPublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedImports: ImportRecord[];
  initialOutcome?: BulkConfirmImportsOutcome | null;
  onCompleted: (outcome: BulkConfirmImportsOutcome) => void;
}

export function BulkPublishDialog({
  open,
  onOpenChange,
  selectedImports,
  initialOutcome = null,
  onCompleted,
}: BulkPublishDialogProps) {
  const { toast } = useToast();
  const [skipErrorRows, setSkipErrorRows] = React.useState(false);
  const [publishImmediately, setPublishImmediately] = React.useState(true);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [outcome, setOutcome] =
    React.useState<BulkConfirmImportsOutcome | null>(initialOutcome);

  const totalValidRows = selectedImports.reduce(
    (sum, item) => sum + item.valid_rows,
    0,
  );
  const totalErrorRows = selectedImports.reduce(
    (sum, item) => sum + item.error_rows,
    0,
  );
  const sheetsWithErrors = selectedImports.filter(
    (item) => item.error_rows > 0,
  ).length;
  const hasDraftAuction = selectedImports.some(
    (item) => item.auction_status !== "published",
  );

  async function handleConfirmAll() {
    if (selectedImports.length === 0) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await importsApi.bulkConfirm({
        import_ids: selectedImports.map((item) => item.id),
        skip_error_rows: skipErrorRows,
        publish_immediately: publishImmediately,
      });
      setOutcome(res.data);
      onCompleted(res.data);
      toast({
        variant:
          res.data.failed_count === 0
            ? "success"
            : res.data.published_count > 0
              ? "info"
              : "destructive",
        title:
          res.data.failed_count === 0
            ? `Published ${res.data.published_count} sheet${res.data.published_count === 1 ? "" : "s"}`
            : `Published ${res.data.published_count} of ${res.data.total_requested} sheets`,
        description: res.data.message,
      });
    } catch (err) {
      setError(err);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && isSubmitting) return;
        onOpenChange(next);
      }}
      title={
        outcome
          ? "Bulk Publish Summary"
          : `Publish ${selectedImports.length} Selected File${selectedImports.length === 1 ? "" : "s"}`
      }
      description={
        outcome
          ? outcome.message
          : "Confirm and persist validated inventory across all selected files and sheets in one go."
      }
      footer={
        outcome ? (
          <>
            {outcome.failed_count > 0 && selectedImports.length > 0 ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setError(null);
                  setOutcome(null);
                }}
              >
                Retry {selectedImports.length} Failed
              </Button>
            ) : null}
            <Button type="button" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              isLoading={isSubmitting}
              loadingText={`Publishing ${selectedImports.length} sheet${selectedImports.length === 1 ? "" : "s"}…`}
              disabled={
                selectedImports.length === 0 ||
                totalValidRows === 0 ||
                (totalErrorRows > 0 && !skipErrorRows)
              }
              leftIcon={<Rocket className="h-4 w-4" />}
              onClick={() => void handleConfirmAll()}
            >
              Publish {selectedImports.length} Sheet
              {selectedImports.length === 1 ? "" : "s"}
            </Button>
          </>
        )
      }
    >
      {outcome ? (
        <div className="space-y-4">
          <Alert
            variant={
              outcome.failed_count === 0
                ? "success"
                : outcome.published_count > 0
                  ? "warning"
                  : "destructive"
            }
          >
            <AlertTitle>
              {outcome.published_count} published · {outcome.failed_count}{" "}
              failed · {outcome.total_imported_items.toLocaleString()} item
              {outcome.total_imported_items === 1 ? "" : "s"} persisted
            </AlertTitle>
            <AlertDescription>{outcome.message}</AlertDescription>
          </Alert>

          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {outcome.results.map((item) => (
              <div
                key={item.import_id}
                className="flex items-start justify-between gap-3 bg-muted p-3 text-xs"
              >
                <div className="flex min-w-0 items-start gap-2">
                  {item.success ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {item.original_filename ?? item.import_id}
                    </p>
                    {item.worksheet_name ? (
                      <p className="font-mono text-[11px] text-muted-foreground">
                        Sheet: {item.worksheet_name}
                      </p>
                    ) : null}
                    <p
                      className={
                        item.success
                          ? "mt-0.5 text-muted-foreground"
                          : "mt-0.5 text-destructive"
                      }
                    >
                      {item.message}
                    </p>
                  </div>
                </div>
                {item.success ? (
                  <Badge variant="success" className="shrink-0 tabular-nums">
                    {item.imported_items.toLocaleString()} items
                  </Badge>
                ) : (
                  <Badge variant="destructive" className="shrink-0">
                    Needs review
                  </Badge>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {error ? <ApiErrorBanner error={error} /> : null}

          <div className="grid grid-cols-3 gap-2 bg-muted p-3 text-center text-xs tabular-nums">
            <div className="bg-card p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Selected
              </p>
              <p className="mt-1 text-lg font-semibold text-foreground">
                {selectedImports.length}
              </p>
            </div>
            <div className="bg-card p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Valid Rows
              </p>
              <p className="mt-1 text-lg font-semibold text-success">
                {totalValidRows.toLocaleString()}
              </p>
            </div>
            <div className="bg-card p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Error Rows
              </p>
              <p
                className={
                  totalErrorRows > 0
                    ? "mt-1 text-lg font-semibold text-destructive"
                    : "mt-1 text-lg font-semibold text-foreground"
                }
              >
                {totalErrorRows.toLocaleString()}
              </p>
            </div>
          </div>

          <div className="max-h-56 space-y-1.5 overflow-y-auto">
            {selectedImports.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 bg-muted px-3 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-foreground">
                      {item.original_filename}
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      <span className="font-mono">
                        {item.worksheet_name ?? "Default"}
                      </span>{" "}
                      · {item.auction_title} · {item.batch_name}
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <p className="font-semibold text-success">
                    {item.valid_rows.toLocaleString()} valid
                  </p>
                  {item.error_rows > 0 ? (
                    <p className="text-[11px] font-medium text-destructive">
                      {item.error_rows.toLocaleString()} err
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {totalErrorRows > 0 ? (
            <div className="space-y-3">
              <Alert variant="warning">
                <AlertTitle>
                  {sheetsWithErrors} selected sheet
                  {sheetsWithErrors === 1 ? "" : "s"} contain{" "}
                  {totalErrorRows.toLocaleString()} validation error
                  {totalErrorRows === 1 ? "" : "s"}
                </AlertTitle>
                <AlertDescription>
                  Invalid rows are never silently discarded. Opt in below to
                  skip invalid rows and publish the{" "}
                  {totalValidRows.toLocaleString()} valid row(s), or close to
                  fix errors in the Spreadsheet Editor first.
                </AlertDescription>
              </Alert>
              <Checkbox
                checked={skipErrorRows}
                onCheckedChange={setSkipErrorRows}
                label={`Skip ${totalErrorRows.toLocaleString()} invalid row(s) and publish ${totalValidRows.toLocaleString()} valid row(s)`}
              />
            </div>
          ) : (
            <Alert variant="success">
              <AlertTitle>All selected sheets validated cleanly</AlertTitle>
              <AlertDescription>
                {totalValidRows.toLocaleString()} normalized item(s) across{" "}
                {selectedImports.length} sheet
                {selectedImports.length === 1 ? "" : "s"} are ready to publish.
              </AlertDescription>
            </Alert>
          )}

          <Checkbox
            checked={publishImmediately}
            onCheckedChange={setPublishImmediately}
            label="Publish batches & imported items immediately"
            description={
              hasDraftAuction
                ? "Sheets in live auctions publish right away; sheets in Draft auctions are staged as draft until you publish the auction."
                : "Items and batches will become immediately visible to authorized customers."
            }
          />
        </div>
      )}
    </Dialog>
  );
}

export interface ExtractWorksheetsDialogProps {
  target: ImportRecord | null;
  onClose: () => void;
  onCompleted: (outcome: ExtractWorksheetsOutcome) => void;
}

export function ExtractWorksheetsDialog({
  target,
  onClose,
  onCompleted,
}: ExtractWorksheetsDialogProps) {
  const { toast } = useToast();
  const [selectedSheets, setSelectedSheets] = React.useState<string[]>(() =>
    target ? [...target.available_worksheets] : [],
  );
  const [confirmImmediately, setConfirmImmediately] = React.useState(true);
  const [skipErrorRows, setSkipErrorRows] = React.useState(false);
  const [publishImmediately, setPublishImmediately] = React.useState(true);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [outcome, setOutcome] = React.useState<ExtractWorksheetsOutcome | null>(
    null,
  );

  if (!target) return null;

  const worksheets = target.available_worksheets;
  const allChecked =
    worksheets.length > 0 && selectedSheets.length === worksheets.length;
  const someChecked =
    selectedSheets.length > 0 && selectedSheets.length < worksheets.length;

  function toggleSheet(name: string, checked: boolean) {
    setSelectedSheets((prev) =>
      checked
        ? prev.includes(name)
          ? prev
          : [...prev, name]
        : prev.filter((item) => item !== name),
    );
  }

  async function handleSubmit() {
    if (!target || selectedSheets.length === 0) return;
    setError(null);
    setIsSubmitting(true);
    try {
      const includeCurrent = Boolean(
        target.worksheet_name && selectedSheets.includes(target.worksheet_name),
      );
      const res = await importsApi.extractWorksheets(target.id, {
        worksheet_names: selectedSheets,
        include_current_worksheet: includeCurrent,
        confirm_immediately: confirmImmediately,
        skip_error_rows: skipErrorRows,
        publish_immediately: publishImmediately,
      });
      setOutcome(res.data);
      onCompleted(res.data);
      toast({
        variant:
          res.data.bulk_confirm && res.data.bulk_confirm.failed_count > 0
            ? "info"
            : "success",
        title: confirmImmediately
          ? "Worksheets imported & processed"
          : `Created ${res.data.created_imports.length} worksheet workspace(s)`,
        description: res.data.message,
      });
    } catch (err) {
      setError(err);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next && !isSubmitting) onClose();
      }}
      title={
        outcome
          ? "Multi-Worksheet Import Summary"
          : "Select Worksheets to Import & Publish"
      }
      description={`Workbook "${target.original_filename}" has ${worksheets.length} worksheet tabs.`}
      footer={
        outcome ? (
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              isLoading={isSubmitting}
              loadingText={
                confirmImmediately
                  ? `Importing & publishing ${selectedSheets.length} sheets…`
                  : `Extracting ${selectedSheets.length} sheets…`
              }
              disabled={selectedSheets.length === 0}
              leftIcon={
                confirmImmediately ? (
                  <Rocket className="h-4 w-4" />
                ) : (
                  <Layers className="h-4 w-4" />
                )
              }
              onClick={() => void handleSubmit()}
            >
              {confirmImmediately
                ? `Import & Publish ${selectedSheets.length} Sheet${selectedSheets.length === 1 ? "" : "s"}`
                : `Create ${selectedSheets.length} Sheet Workspace${selectedSheets.length === 1 ? "" : "s"}`}
            </Button>
          </>
        )
      }
    >
      {outcome ? (
        <div className="space-y-4">
          <Alert
            variant={
              outcome.bulk_confirm
                ? outcome.bulk_confirm.failed_count === 0
                  ? "success"
                  : outcome.bulk_confirm.published_count > 0
                    ? "warning"
                    : "destructive"
                : "success"
            }
          >
            <AlertTitle>
              {outcome.bulk_confirm
                ? `${outcome.bulk_confirm.published_count} published · ${outcome.bulk_confirm.failed_count} failed`
                : `Extracted ${outcome.created_imports.length} worksheet(s)`}
            </AlertTitle>
            <AlertDescription>{outcome.message}</AlertDescription>
          </Alert>

          {outcome.bulk_confirm ? (
            <div className="max-h-64 space-y-1.5 overflow-y-auto">
              {outcome.bulk_confirm.results.map((item) => (
                <div
                  key={item.import_id}
                  className="flex items-start justify-between gap-3 bg-muted p-3 text-xs"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    {item.success ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                    )}
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-foreground">
                        {item.worksheet_name ?? "Default"}
                      </p>
                      <p
                        className={
                          item.success
                            ? "mt-0.5 text-muted-foreground"
                            : "mt-0.5 text-destructive"
                        }
                      >
                        {item.message}
                      </p>
                    </div>
                  </div>
                  {item.success ? (
                    <Badge variant="success" className="shrink-0 tabular-nums">
                      {item.imported_items.toLocaleString()} items
                    </Badge>
                  ) : (
                    <Badge variant="destructive" className="shrink-0">
                      Needs review
                    </Badge>
                  )}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-4">
          {error ? <ApiErrorBanner error={error} /> : null}

          <div className="space-y-2 bg-muted p-3.5">
            <Checkbox
              checked={allChecked}
              indeterminate={someChecked}
              onCheckedChange={(checked) =>
                setSelectedSheets(checked ? [...worksheets] : [])
              }
              label={`Select all ${worksheets.length} worksheets`}
            />

            <div className="max-h-52 space-y-1.5 overflow-y-auto pt-1">
              {worksheets.map((ws) => {
                const isCurrent = ws === target.worksheet_name;
                return (
                  <div
                    key={ws}
                    className="flex items-center justify-between gap-2 bg-card px-3 py-2"
                  >
                    <Checkbox
                      checked={selectedSheets.includes(ws)}
                      onCheckedChange={(checked) => toggleSheet(ws, checked)}
                      label={<span className="font-mono text-xs">{ws}</span>}
                    />
                    <div className="flex items-center gap-1.5">
                      {isCurrent ? (
                        <Badge variant="secondary" className="text-[10px]">
                          Current tab
                        </Badge>
                      ) : null}
                      {isCurrent && target.status === "PUBLISHED" ? (
                        <Badge variant="success" className="text-[10px]">
                          Already Published
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <Checkbox
              checked={confirmImmediately}
              onCheckedChange={setConfirmImmediately}
              label="Publish selected worksheets immediately after extraction"
              description="Uncheck to create draft workspaces you can edit in the Spreadsheet Editor first."
            />

            {confirmImmediately ? (
              <>
                <Checkbox
                  checked={publishImmediately}
                  onCheckedChange={setPublishImmediately}
                  label="Publish batch & imported items live"
                  description={
                    target.auction_status === "published"
                      ? "Parent auction is live — items go live to customers immediately."
                      : "Parent auction is Draft — items are staged as draft until you publish the auction."
                  }
                />
                <Checkbox
                  checked={skipErrorRows}
                  onCheckedChange={setSkipErrorRows}
                  label="Skip invalid rows if any sheet has validation errors"
                />
              </>
            ) : null}
          </div>
        </div>
      )}
    </Dialog>
  );
}
