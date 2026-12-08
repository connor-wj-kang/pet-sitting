"use client";

import { Copy, MoreHorizontal, Trash2 } from "lucide-react";

import type { LeadDocument, LeadId, LeadStatus } from "@/lib/leads";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  formatLeadDateTime,
  LEAD_ROLE_LABELS,
  LEAD_STATUS_BADGE_VARIANTS,
  LEAD_STATUS_LABELS,
} from "@/lib/leads";

type LeadTableRowProps = {
  lead: LeadDocument;
  onCopyPhone: (phone: string) => void;
  onQuickStatusChange: (lead: LeadDocument, nextStatus: LeadStatus) => void;
  onRequestDelete: (lead: LeadDocument) => void;
  onSelect: (id: LeadId) => void;
};

const LeadTableRow = ({
  lead,
  onCopyPhone,
  onQuickStatusChange,
  onRequestDelete,
  onSelect,
}: LeadTableRowProps) => {
  return (
    <TableRow>
      <TableCell className="max-w-48">
        <div className="flex flex-col gap-0.5">
          <button
            className="
              w-fit text-left font-medium text-foreground underline-offset-4
              hover:underline
              focus-visible:ring-2 focus-visible:ring-ring
              focus-visible:outline-none
            "
            onClick={() => {
              onSelect(lead._id);
            }}
            type="button"
          >
            {lead.name}
          </button>
          {lead.note ? (
            <span className="truncate text-xs text-muted-foreground">
              {lead.note}
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell>
        <Badge variant="outline">{LEAD_ROLE_LABELS[lead.role]}</Badge>
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-1">
          <span className="font-mono text-xs">{lead.phone}</span>
          <Button
            aria-label={`复制 ${lead.name} 的手机号`}
            onClick={() => {
              onCopyPhone(lead.phone);
            }}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <Copy />
          </Button>
        </div>
      </TableCell>
      <TableCell className="max-w-40 truncate text-muted-foreground">
        {lead.community || "—"}
      </TableCell>
      <TableCell>
        <Badge variant={LEAD_STATUS_BADGE_VARIANTS[lead.status]}>
          {LEAD_STATUS_LABELS[lead.status]}
        </Badge>
      </TableCell>
      <TableCell className="max-w-48 truncate text-muted-foreground">
        {lead.adminNote || "暂无跟进备注"}
      </TableCell>
      <TableCell className="text-muted-foreground">{lead.source}</TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatLeadDateTime(lead._creationTime)}
      </TableCell>
      <TableCell className="text-right">
        <div className="flex items-center justify-end gap-1">
          <Button
            onClick={() => {
              onSelect(lead._id);
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            跟进
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label={`更多操作：${lead.name}`}
                  size="icon-sm"
                  variant="ghost"
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                {lead.status !== "CONTACTED" ? (
                  <DropdownMenuItem
                    onClick={() => {
                      onQuickStatusChange(lead, "CONTACTED");
                    }}
                  >
                    标记为已联系
                  </DropdownMenuItem>
                ) : null}
                {lead.status !== "CLOSED" ? (
                  <DropdownMenuItem
                    onClick={() => {
                      onQuickStatusChange(lead, "CLOSED");
                    }}
                  >
                    标记为已关闭
                  </DropdownMenuItem>
                ) : null}
                {lead.status !== "NEW" ? (
                  <DropdownMenuItem
                    onClick={() => {
                      onQuickStatusChange(lead, "NEW");
                    }}
                  >
                    重置为待跟进
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem
                  onClick={() => {
                    onRequestDelete(lead);
                  }}
                  variant="destructive"
                >
                  <Trash2 />
                  删除线索
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  );
};

export default LeadTableRow;
