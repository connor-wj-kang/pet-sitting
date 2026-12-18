"use client";

import type { FunctionReturnType } from "convex/server";

import { api } from "@pet-sitting/backend/api-spec";
import { usePaginatedQuery, useQuery } from "convex/react";
import {
  CheckCircle2,
  Database,
  Handshake,
  MapPin,
  PencilLine,
  Plus,
  RefreshCw,
  Search,
  Trees,
  Upload,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";

import BeijingPlacesMap from "@/components/pet-places/beijing-places-map";
import ImportOpenDataDialog from "@/components/pet-places/import-open-data-dialog";
import PlaceDetailSheet from "@/components/pet-places/place-detail-sheet";
import SyncAmapDialog from "@/components/pet-places/sync-amap-dialog";
import PageHeader from "@/components/shared/page-header";
import PaginationFooter from "@/components/shared/pagination-footer";
import StatusBadge from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHydrated } from "@/hooks/use-hydrated";
import { BEIJING_DISTRICTS } from "@/lib/beijing-districts";
import { formatDateTime, getStatusLabel } from "@/lib/formatters";

type CategoryFilter = "ALL" | PetPlaceItem["category"];

type DogPolicyFilter = "ALL" | PetPlaceItem["dogPolicy"];
type PartnerStatusFilter = "ALL" | PetPlaceItem["partnerStatus"];
type PetPlaceItem = FunctionReturnType<
  typeof api.petPlaces.admin.list
>["page"][number];
type SourceFilter = "ALL" | PetPlaceItem["source"];
type ViewTab = "list" | "map";

const PAGE_SIZE = 30;

const CATEGORY_FILTERS: readonly { label: string; value: CategoryFilter }[] = [
  { label: "全部分类", value: "ALL" },
  { label: "公园 / 绿地", value: "PARK" },
  { label: "猫狗洗浴 / 美容", value: "GROOMING" },
  { label: "宠物医院", value: "VET" },
];

const DOG_POLICY_FILTERS: readonly {
  label: string;
  value: DogPolicyFilter;
}[] = [
  { label: "全部携宠政策", value: "ALL" },
  { label: "宠物友好", value: "FRIENDLY" },
  { label: "牵绳可入", value: "LEASH_ONLY" },
  { label: "外围绿道", value: "OUTER_ONLY" },
  { label: "禁止携宠", value: "FORBIDDEN" },
  { label: "待核实", value: "UNKNOWN" },
];

const PARTNER_FILTERS: readonly {
  label: string;
  value: PartnerStatusFilter;
}[] = [
  { label: "全部合作状态", value: "ALL" },
  { label: "重点 BD", value: "TARGET" },
  { label: "已联系", value: "CONTACTED" },
  { label: "已合作", value: "PARTNERED" },
  { label: "暂不合作", value: "NONE" },
];

const SOURCE_FILTERS: readonly { label: string; value: SourceFilter }[] = [
  { label: "全部来源", value: "ALL" },
  { label: "高德 POI", value: "AMAP" },
  { label: "北京公共数据", value: "BEIJING_OPEN_DATA" },
  { label: "人工录入", value: "MANUAL" },
];

const isCategoryFilter = (value: unknown): value is CategoryFilter => {
  return CATEGORY_FILTERS.some((item) => item.value === value);
};

const isDogPolicyFilter = (value: unknown): value is DogPolicyFilter => {
  return DOG_POLICY_FILTERS.some((item) => item.value === value);
};

const isPartnerFilter = (value: unknown): value is PartnerStatusFilter => {
  return PARTNER_FILTERS.some((item) => item.value === value);
};

const isSourceFilter = (value: unknown): value is SourceFilter => {
  return SOURCE_FILTERS.some((item) => item.value === value);
};

const isViewTab = (value: unknown): value is ViewTab => {
  return value === "list" || value === "map";
};

const PetPlacesPageClient = () => {
  const isHydrated = useHydrated();
  const [activeTab, setActiveTab] = useState<ViewTab>("list");
  const [districtFilter, setDistrictFilter] = useState("ALL");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("ALL");
  const [dogPolicyFilter, setDogPolicyFilter] =
    useState<DogPolicyFilter>("ALL");
  const [partnerStatusFilter, setPartnerStatusFilter] =
    useState<PartnerStatusFilter>("ALL");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("ALL");
  const [searchInput, setSearchInput] = useState("");

  const [isAmapDialogOpen, setAmapDialogOpen] = useState(false);
  const [isOpenDataDialogOpen, setOpenDataDialogOpen] = useState(false);
  const [sheetState, setSheetState] = useState<{
    mode: "create" | "edit";
    open: boolean;
    place: null | PetPlaceItem;
  }>({
    mode: "create",
    open: false,
    place: null,
  });

  const queryFilters = useMemo(() => {
    const trimmedSearch = searchInput.trim();

    return {
      ...(categoryFilter !== "ALL" ? { category: categoryFilter } : {}),
      ...(districtFilter !== "ALL" ? { district: districtFilter } : {}),
      ...(dogPolicyFilter !== "ALL" ? { dogPolicy: dogPolicyFilter } : {}),
      ...(partnerStatusFilter !== "ALL"
        ? { partnerStatus: partnerStatusFilter }
        : {}),
      ...(trimmedSearch.length > 0 ? { search: trimmedSearch } : {}),
      ...(sourceFilter !== "ALL" ? { source: sourceFilter } : {}),
    };
  }, [
    categoryFilter,
    districtFilter,
    dogPolicyFilter,
    partnerStatusFilter,
    searchInput,
    sourceFilter,
  ]);

  const stats = useQuery(
    api.petPlaces.admin.getStats,
    isHydrated ? {} : "skip",
  );
  const mapPoints = useQuery(
    api.petPlaces.admin.listMapPoints,
    isHydrated ? queryFilters : "skip",
  );
  const { loadMore, results, status } = usePaginatedQuery(
    api.petPlaces.admin.list,
    isHydrated ? queryFilters : "skip",
    { initialNumItems: PAGE_SIZE },
  );

  const hasActiveFilters =
    districtFilter !== "ALL" ||
    categoryFilter !== "ALL" ||
    dogPolicyFilter !== "ALL" ||
    partnerStatusFilter !== "ALL" ||
    sourceFilter !== "ALL" ||
    searchInput.trim().length > 0;

  const resetFilters = () => {
    setDistrictFilter("ALL");
    setCategoryFilter("ALL");
    setDogPolicyFilter("ALL");
    setPartnerStatusFilter("ALL");
    setSourceFilter("ALL");
    setSearchInput("");
  };

  const openEditById = (placeId: PetPlaceItem["_id"]) => {
    const found = results.find((item) => item._id === placeId);

    if (found !== undefined) {
      setSheetState({ mode: "edit", open: true, place: found });
      return;
    }

    const fromMap = mapPoints?.find((item) => item._id === placeId);

    if (fromMap !== undefined) {
      const now = Date.now();

      setSheetState({
        mode: "edit",
        open: true,
        place: {
          _creationTime: now,
          _id: fromMap._id,
          acceptsLargeDog: false,
          adcode: "",
          address: fromMap.address,
          amapPoiId: undefined,
          amapTypeCode: "",
          businessArea: fromMap.businessArea,
          category: fromMap.category,
          catFriendly: fromMap.catFriendly,
          city: "北京市",
          costText: "",
          district: fromMap.district,
          dogPolicy: fromMap.dogPolicy,
          geohash4: undefined,
          geohash5: undefined,
          hasOffLeashArea: fromMap.hasOffLeashArea,
          hasSelfWash: fromMap.hasSelfWash,
          hasWasteBag: false,
          latitude: fromMap.latitude,
          longitude: fromMap.longitude,
          name: fromMap.name,
          nameKey: "",
          openDataAuthority: "",
          openDataParkLevel: "",
          openTime: fromMap.openTime,
          operatorNote: "",
          parkingNote: "",
          partnerStatus: fromMap.partnerStatus,
          phone: fromMap.phone,
          rating: fromMap.rating,
          source: fromMap.sources[0] ?? "MANUAL",
          sources: fromMap.sources,
          syncedAt: now,
          updatedAt: now,
          verifiedAt: null,
        },
      });
    }
  };

  const amapConfigured = stats?.amapConfigured ?? false;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        actions={
          <>
            <Button
              onClick={() => {
                setAmapDialogOpen(true);
              }}
              size="sm"
              type="button"
              variant="default"
            >
              <RefreshCw className="size-4" />
              同步高德 POI
            </Button>
            <Button
              onClick={() => {
                setOpenDataDialogOpen(true);
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              <Upload className="size-4" />
              导入北京公共数据
            </Button>
            <Button
              onClick={() => {
                setSheetState({ mode: "create", open: true, place: null });
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              <Plus className="size-4" />
              手动新增点位
            </Button>
          </>
        }
        description="整合高德 POI 2.0 与北京市公共数据开放平台《北京市公园名录》，沉淀海淀/朝阳等全北京公园遛狗信息、猫狗洗浴美容店与宠物医院基础点位。"
        title="北京宠物点位库"
      />

      <div
        className="
          grid gap-4
          sm:grid-cols-2
          lg:grid-cols-4
        "
      >
        <Card>
          <CardHeader className="flex items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              点位总量（北京）
            </CardTitle>
            <Database className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {stats === undefined ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <>
                <div className="text-2xl font-bold tabular-nums">
                  {String(stats.totalCount)}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  公园 {String(stats.parkCount)} · 洗浴美容{" "}
                  {String(stats.groomingCount)} · 宠物医院{" "}
                  {String(stats.vetCount)}
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              可遛狗 / 禁入对比
            </CardTitle>
            <Trees className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {stats === undefined ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <>
                <div className="text-2xl font-bold tabular-nums">
                  {String(stats.dogFriendlyCount)}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  友好/牵绳可入 · 禁止入内 {String(stats.forbiddenCount)} ·
                  待核实 {String(stats.unverifiedCount)}
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              数据覆盖与落图
            </CardTitle>
            <CheckCircle2 className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {stats === undefined ? (
              <Skeleton className="h-8 w-20" />
            ) : (
              <>
                <div className="text-2xl font-bold tabular-nums">
                  {String(stats.geocodedCount)}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  已落图坐标 · 公共数据 {String(stats.openDataCount)} · 覆盖{" "}
                  {String(stats.byDistrict.length)} 个行政区
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              BD 合作 & 高德通道
            </CardTitle>
            <Handshake className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {stats === undefined ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold tabular-nums">
                    {String(stats.contactedOrPartneredCount)}
                  </span>
                  <Badge variant={stats.amapConfigured ? "default" : "outline"}>
                    {stats.amapConfigured ? "高德 Key 已就绪" : "待配高德 Key"}
                  </Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  已联系或已签约合作洗浴店/地推点位
                </p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <Tabs
          onValueChange={(value) => {
            if (isViewTab(value)) {
              setActiveTab(value);
            }
          }}
          value={activeTab}
        >
          <CardHeader className="gap-3">
            <div
              className="
                flex flex-col gap-3
                lg:flex-row lg:items-center lg:justify-between
              "
            >
              <div>
                <CardTitle className="text-base">点位检索与视图切换</CardTitle>
                <CardDescription>
                  按行政区、分类、遛狗政策、数据来源与 BD
                  状态筛选，实时同步列表与地图分布。
                </CardDescription>
              </div>
              <TabsList>
                <TabsTrigger value="list">列表管理</TabsTrigger>
                <TabsTrigger value="map">
                  <MapPin className="size-4" />
                  北京点位分布图
                </TabsTrigger>
              </TabsList>
            </div>

            <div
              className="
                grid gap-3
                sm:grid-cols-2
                lg:grid-cols-3
              "
            >
              <InputGroup>
                <InputGroupAddon align="inline-start">
                  <Search className="size-4" />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label="搜索点位名称、地址或商圈"
                  onChange={(event) => {
                    setSearchInput(event.target.value);
                  }}
                  placeholder="搜索公园、洗浴店、商圈（如 西北旺 / 永丰）"
                  value={searchInput}
                />
                {searchInput.length > 0 ? (
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      aria-label="清空搜索"
                      onClick={() => {
                        setSearchInput("");
                      }}
                      size="icon-xs"
                    >
                      <X className="size-3.5" />
                    </InputGroupButton>
                  </InputGroupAddon>
                ) : null}
              </InputGroup>

              <Select
                onValueChange={(value) => {
                  if (typeof value === "string" && value.length > 0) {
                    setDistrictFilter(value);
                  }
                }}
                value={districtFilter}
              >
                <SelectTrigger aria-label="按行政区筛选" className="w-full">
                  <SelectValue>
                    {districtFilter === "ALL" ? "全部行政区" : districtFilter}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="ALL">全部行政区</SelectItem>
                    {BEIJING_DISTRICTS.map((item) => (
                      <SelectItem key={item.adcode} value={item.name}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                onValueChange={(value) => {
                  if (isCategoryFilter(value)) {
                    setCategoryFilter(value);
                  }
                }}
                value={categoryFilter}
              >
                <SelectTrigger aria-label="按点位分类筛选" className="w-full">
                  <SelectValue>
                    {CATEGORY_FILTERS.find((i) => i.value === categoryFilter)
                      ?.label ?? "全部分类"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {CATEGORY_FILTERS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                onValueChange={(value) => {
                  if (isDogPolicyFilter(value)) {
                    setDogPolicyFilter(value);
                  }
                }}
                value={dogPolicyFilter}
              >
                <SelectTrigger aria-label="按遛狗政策筛选" className="w-full">
                  <SelectValue>
                    {DOG_POLICY_FILTERS.find((i) => i.value === dogPolicyFilter)
                      ?.label ?? "全部携宠政策"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {DOG_POLICY_FILTERS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                onValueChange={(value) => {
                  if (isPartnerFilter(value)) {
                    setPartnerStatusFilter(value);
                  }
                }}
                value={partnerStatusFilter}
              >
                <SelectTrigger aria-label="按合作状态筛选" className="w-full">
                  <SelectValue>
                    {PARTNER_FILTERS.find(
                      (i) => i.value === partnerStatusFilter,
                    )?.label ?? "全部合作状态"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {PARTNER_FILTERS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <Select
                onValueChange={(value) => {
                  if (isSourceFilter(value)) {
                    setSourceFilter(value);
                  }
                }}
                value={sourceFilter}
              >
                <SelectTrigger aria-label="按数据来源筛选" className="w-full">
                  <SelectValue>
                    {SOURCE_FILTERS.find((i) => i.value === sourceFilter)
                      ?.label ?? "全部来源"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {SOURCE_FILTERS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {hasActiveFilters ? (
              <div className="flex items-center justify-end">
                <Button
                  onClick={resetFilters}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  重置全部筛选
                </Button>
              </div>
            ) : null}
          </CardHeader>

          <CardContent className="pt-4">
            <TabsContent value="list">
              {status === "LoadingFirstPage" ? (
                <div
                  aria-busy="true"
                  aria-label="点位列表加载中"
                  className="flex flex-col gap-3"
                  role="status"
                >
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : results.length === 0 ? (
                <Empty className="border">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <MapPin />
                    </EmptyMedia>
                    <EmptyTitle>
                      {hasActiveFilters
                        ? "没有符合当前筛选条件的点位"
                        : "点位库尚未录入北京数据"}
                    </EmptyTitle>
                    <EmptyDescription>
                      {hasActiveFilters
                        ? "可以放宽行政区、分类或政策筛选条件后重试。"
                        : "可通过「同步高德 POI」拉取北京市各区公园与洗浴店，或导入北京市公共数据开放平台《北京市公园名录》CSV/JSON。"}
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent className="flex flex-wrap justify-center gap-2">
                    {hasActiveFilters ? (
                      <Button
                        onClick={resetFilters}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        重置筛选
                      </Button>
                    ) : (
                      <>
                        <Button
                          onClick={() => {
                            setAmapDialogOpen(true);
                          }}
                          size="sm"
                          type="button"
                        >
                          同步高德 POI
                        </Button>
                        <Button
                          onClick={() => {
                            setOpenDataDialogOpen(true);
                          }}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          导入北京公共数据
                        </Button>
                      </>
                    )}
                  </EmptyContent>
                </Empty>
              ) : (
                <div className="flex flex-col gap-4">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>点位名称 / 商圈</TableHead>
                        <TableHead>分类 & 来源</TableHead>
                        <TableHead>行政区 / 地址</TableHead>
                        <TableHead>携宠政策 & 标签</TableHead>
                        <TableHead>合作 & 更新</TableHead>
                        <TableHead className="text-right">操作</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {results.map((place) => (
                        <TableRow key={place._id}>
                          <TableCell>
                            <div className="flex flex-col gap-0.5">
                              <span className="font-medium">{place.name}</span>
                              <span className="text-xs text-muted-foreground">
                                {place.businessArea ||
                                  place.openDataParkLevel ||
                                  "—"}
                                {place.rating !== null
                                  ? ` · 评分 ${place.rating.toFixed(1)}`
                                  : ""}
                                {place.costText ? ` · ¥${place.costText}` : ""}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1">
                              <StatusBadge status={place.category} />
                              {place.sources.map((src) => (
                                <Badge key={src} variant="outline">
                                  {getStatusLabel(src)}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex max-w-xs flex-col gap-0.5">
                              <span className="text-sm">{place.district}</span>
                              <span
                                className="
                                  truncate text-xs text-muted-foreground
                                "
                              >
                                {place.address || "暂无详细地址"}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1">
                              <StatusBadge status={place.dogPolicy} />
                              {place.catFriendly ? (
                                <Badge variant="outline">猫友好</Badge>
                              ) : null}
                              {place.hasSelfWash ? (
                                <Badge variant="outline">自助洗</Badge>
                              ) : null}
                              {place.hasOffLeashArea ? (
                                <Badge variant="outline">散放草坪</Badge>
                              ) : null}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-col gap-1">
                              <StatusBadge status={place.partnerStatus} />
                              <span
                                className="
                                  text-xs text-muted-foreground tabular-nums
                                "
                              >
                                {formatDateTime(place.updatedAt)}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              onClick={() => {
                                setSheetState({
                                  mode: "edit",
                                  open: true,
                                  place,
                                });
                              }}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              <PencilLine className="size-3.5" />
                              标注
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>

                  <PaginationFooter
                    count={results.length}
                    itemLabel="个北京点位"
                    onLoadMore={() => {
                      loadMore(PAGE_SIZE);
                    }}
                    status={status}
                  />
                </div>
              )}
            </TabsContent>

            <TabsContent value="map">
              <BeijingPlacesMap onOpenEdit={openEditById} points={mapPoints} />
            </TabsContent>
          </CardContent>
        </Tabs>
      </Card>

      <SyncAmapDialog
        amapConfigured={amapConfigured}
        onOpenChange={setAmapDialogOpen}
        open={isAmapDialogOpen}
      />

      <ImportOpenDataDialog
        amapConfigured={amapConfigured}
        onOpenChange={setOpenDataDialogOpen}
        open={isOpenDataDialogOpen}
      />

      <PlaceDetailSheet
        mode={sheetState.mode}
        onOpenChange={(open) => {
          setSheetState((prev) => ({ ...prev, open }));
        }}
        open={sheetState.open}
        place={sheetState.place}
      />
    </div>
  );
};

export default PetPlacesPageClient;
