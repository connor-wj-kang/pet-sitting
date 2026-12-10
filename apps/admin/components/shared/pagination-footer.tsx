"use client";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

type PaginationFooterProps = {
  count: number;
  itemLabel?: string;
  onLoadMore: () => void;
  status: "CanLoadMore" | "Exhausted" | "LoadingFirstPage" | "LoadingMore";
};

const PaginationFooter = ({
  count,
  itemLabel = "条记录",
  onLoadMore,
  status,
}: PaginationFooterProps) => {
  if (status === "LoadingFirstPage") {
    return null;
  }

  return (
    <div
      className="
        flex w-full items-center justify-between gap-4 border-t pt-4 text-xs
        text-muted-foreground
      "
    >
      <span>
        已加载 {String(count)} {itemLabel}
      </span>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button
          disabled={status === "LoadingMore"}
          onClick={onLoadMore}
          size="sm"
          variant="outline"
        >
          {status === "LoadingMore" ? (
            <Spinner data-icon="inline-start" />
          ) : null}
          加载更多
        </Button>
      ) : (
        <span>已显示全部结果</span>
      )}
    </div>
  );
};

export default PaginationFooter;
