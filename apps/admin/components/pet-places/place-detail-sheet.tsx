"use client";

import type { FunctionReturnType } from "convex/server";
import type { FormEvent } from "react";

import { api } from "@pet-sitting/backend/api-spec";
import { useMutation } from "convex/react";
import { ExternalLink, Trash2 } from "lucide-react";
import { useState } from "react";

import StatusBadge from "@/components/shared/status-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { BEIJING_DISTRICTS, buildAmapMarkerUrl } from "@/lib/beijing-districts";
import {
  formatDateTime,
  getAdminErrorMessage,
  getStatusLabel,
} from "@/lib/formatters";

type PetPlaceItem = FunctionReturnType<
  typeof api.petPlaces.admin.list
>["page"][number];

type PlaceCategory = PetPlaceItem["category"];
type PlaceDetailSheetProps = {
  mode: "create" | "edit";
  onOpenChange: (open: boolean) => void;
  open: boolean;
  place: null | PetPlaceItem;
};
type PlaceDogPolicy = PetPlaceItem["dogPolicy"];

type PlaceFormBodyProps = {
  mode: "create" | "edit";
  onClose: () => void;
  place: null | PetPlaceItem;
};

type PlacePartnerStatus = PetPlaceItem["partnerStatus"];

const CATEGORY_ITEMS: readonly { label: string; value: PlaceCategory }[] = [
  { label: "公园 / 绿地", value: "PARK" },
  { label: "猫狗洗浴 / 美容", value: "GROOMING" },
  { label: "宠物医院", value: "VET" },
];

const DOG_POLICY_ITEMS: readonly { label: string; value: PlaceDogPolicy }[] = [
  { label: "宠物友好（欢迎携宠）", value: "FRIENDLY" },
  { label: "牵绳可入（需拴绳/嘴套）", value: "LEASH_ONLY" },
  { label: "仅外围绿道/广场可遛", value: "OUTER_ONLY" },
  { label: "禁止携宠入内", value: "FORBIDDEN" },
  { label: "待人工核实", value: "UNKNOWN" },
];

const PARTNER_STATUS_ITEMS: readonly {
  label: string;
  value: PlacePartnerStatus;
}[] = [
  { label: "暂不合作", value: "NONE" },
  { label: "重点 BD 目标", value: "TARGET" },
  { label: "已联系沟通", value: "CONTACTED" },
  { label: "已签约/互推合作", value: "PARTNERED" },
];

const isCategory = (value: unknown): value is PlaceCategory => {
  return value === "GROOMING" || value === "PARK" || value === "VET";
};

const isDogPolicy = (value: unknown): value is PlaceDogPolicy => {
  return (
    value === "FORBIDDEN" ||
    value === "FRIENDLY" ||
    value === "LEASH_ONLY" ||
    value === "OUTER_ONLY" ||
    value === "UNKNOWN"
  );
};

const isPartnerStatus = (value: unknown): value is PlacePartnerStatus => {
  return (
    value === "CONTACTED" ||
    value === "NONE" ||
    value === "PARTNERED" ||
    value === "TARGET"
  );
};

const parseOptionalCoord = (raw: string): null | number => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) ? parsed : Number.NaN;
};

const PlaceFormBody = ({ mode, onClose, place }: PlaceFormBodyProps) => {
  const createPlace = useMutation(api.petPlaces.admin.createPlace);
  const updatePlace = useMutation(api.petPlaces.admin.updatePlace);
  const deletePlace = useMutation(api.petPlaces.admin.deletePlace);

  const [name, setName] = useState(place?.name ?? "");
  const [category, setCategory] = useState<PlaceCategory>(
    place?.category ?? "PARK",
  );
  const [district, setDistrict] = useState(place?.district ?? "海淀区");
  const [businessArea, setBusinessArea] = useState(place?.businessArea ?? "");
  const [address, setAddress] = useState(place?.address ?? "");
  const [phone, setPhone] = useState(place?.phone ?? "");
  const [openTime, setOpenTime] = useState(place?.openTime ?? "");
  const [costText, setCostText] = useState(place?.costText ?? "");
  const [latitudeInput, setLatitudeInput] = useState(
    place?.latitude !== null && place?.latitude !== undefined
      ? String(place.latitude)
      : "",
  );
  const [longitudeInput, setLongitudeInput] = useState(
    place?.longitude !== null && place?.longitude !== undefined
      ? String(place.longitude)
      : "",
  );
  const [dogPolicy, setDogPolicy] = useState<PlaceDogPolicy>(
    place?.dogPolicy ?? "UNKNOWN",
  );
  const [partnerStatus, setPartnerStatus] = useState<PlacePartnerStatus>(
    place?.partnerStatus ?? "NONE",
  );
  const [catFriendly, setCatFriendly] = useState(place?.catFriendly ?? false);
  const [hasSelfWash, setHasSelfWash] = useState(place?.hasSelfWash ?? false);
  const [acceptsLargeDog, setAcceptsLargeDog] = useState(
    place?.acceptsLargeDog ?? false,
  );
  const [hasOffLeashArea, setHasOffLeashArea] = useState(
    place?.hasOffLeashArea ?? false,
  );
  const [hasWasteBag, setHasWasteBag] = useState(place?.hasWasteBag ?? false);
  const [parkingNote, setParkingNote] = useState(place?.parkingNote ?? "");
  const [operatorNote, setOperatorNote] = useState(place?.operatorNote ?? "");
  const [isSaving, setSaving] = useState(false);
  const [isDeleting, setDeleting] = useState(false);
  const [isDeleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (isSaving) {
      return;
    }

    const lat = parseOptionalCoord(latitudeInput);
    const lng = parseOptionalCoord(longitudeInput);

    if (
      (lat !== null && Number.isNaN(lat)) ||
      (lng !== null && Number.isNaN(lng))
    ) {
      toast.add({
        description: "经纬度格式无效，请输入有效数字或留空",
        title: "坐标校验失败",
        type: "error",
      });
      return;
    }

    if ((lat === null) !== (lng === null)) {
      toast.add({
        description: "经度和纬度需要成对填写或同时留空",
        title: "坐标校验失败",
        type: "error",
      });
      return;
    }

    setSaving(true);

    try {
      if (mode === "create") {
        if (name.trim().length === 0) {
          toast.add({
            description: "请输入点位名称",
            title: "信息不完整",
            type: "error",
          });
          setSaving(false);
          return;
        }

        await createPlace({
          acceptsLargeDog,
          address,
          businessArea,
          category,
          catFriendly,
          costText,
          district,
          dogPolicy,
          hasOffLeashArea,
          hasSelfWash,
          hasWasteBag,
          latitude: lat,
          longitude: lng,
          name,
          openTime,
          operatorNote,
          parkingNote,
          partnerStatus,
          phone,
        });
        toast.add({
          description: name.trim(),
          title: "已新增点位",
          type: "success",
        });
        onClose();
        return;
      }

      if (place === null) {
        return;
      }

      await updatePlace({
        acceptsLargeDog,
        address,
        businessArea,
        catFriendly,
        costText,
        dogPolicy,
        hasOffLeashArea,
        hasSelfWash,
        hasWasteBag,
        id: place._id,
        latitude: lat,
        longitude: lng,
        openTime,
        operatorNote,
        parkingNote,
        partnerStatus,
        phone,
      });
      toast.add({
        description: place.name,
        title: "已保存点位核验标注",
        type: "success",
      });
      onClose();
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "保存点位失败"),
        title: "保存点位失败",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (place === null || isDeleting) {
      return;
    }

    setDeleting(true);

    try {
      await deletePlace({ id: place._id });
      toast.add({
        description: place.name,
        title: "已删除点位",
        type: "success",
      });
      setDeleteConfirmOpen(false);
      onClose();
    } catch (error) {
      toast.add({
        description: getAdminErrorMessage(error, "删除点位失败"),
        title: "删除点位失败",
        type: "error",
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
      >
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
          {mode === "edit" && place !== null ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={place.category} />
                <StatusBadge status={place.dogPolicy} />
                {place.sources.map((src) => (
                  <Badge key={src} variant="outline">
                    {getStatusLabel(src)}
                  </Badge>
                ))}
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">高德 POI ID</dt>
                  <dd className="font-mono">{place.amapPoiId || "—"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">最近核验时间</dt>
                  <dd>{formatDateTime(place.verifiedAt)}</dd>
                </div>
                {place.openDataParkLevel ? (
                  <div>
                    <dt className="text-muted-foreground">公共数据类别</dt>
                    <dd>{place.openDataParkLevel}</dd>
                  </div>
                ) : null}
                {place.openDataAuthority ? (
                  <div>
                    <dt className="text-muted-foreground">主管单位</dt>
                    <dd>{place.openDataAuthority}</dd>
                  </div>
                ) : null}
              </dl>

              {place.latitude !== null && place.longitude !== null ? (
                <div>
                  <a
                    className={buttonVariants({
                      size: "sm",
                      variant: "outline",
                    })}
                    href={buildAmapMarkerUrl(
                      place.longitude,
                      place.latitude,
                      place.name,
                    )}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <ExternalLink className="size-4" />
                    在高德地图中打开核对位置
                  </a>
                </div>
              ) : null}

              <Separator />
            </>
          ) : null}

          <FieldGroup>
            {mode === "create" ? (
              <>
                <Field>
                  <FieldLabel htmlFor="place-name">点位名称</FieldLabel>
                  <Input
                    id="place-name"
                    onChange={(event) => {
                      setName(event.target.value);
                    }}
                    placeholder="例如：中关村森林公园 / 永丰小爪洗护馆"
                    required
                    value={name}
                  />
                </Field>

                <div
                  className="
                    grid gap-4
                    sm:grid-cols-2
                  "
                >
                  <Field>
                    <FieldLabel>点位分类</FieldLabel>
                    <Select
                      onValueChange={(value) => {
                        if (isCategory(value)) {
                          setCategory(value);
                        }
                      }}
                      value={category}
                    >
                      <SelectTrigger
                        aria-label="选择点位分类"
                        className="w-full"
                      >
                        <SelectValue>
                          {CATEGORY_ITEMS.find((i) => i.value === category)
                            ?.label ?? "公园 / 绿地"}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {CATEGORY_ITEMS.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>

                  <Field>
                    <FieldLabel>北京市行政区</FieldLabel>
                    <Select
                      onValueChange={(value) => {
                        if (typeof value === "string" && value.length > 0) {
                          setDistrict(value);
                        }
                      }}
                      value={district}
                    >
                      <SelectTrigger aria-label="选择行政区" className="w-full">
                        <SelectValue>{district}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {BEIJING_DISTRICTS.map((item) => (
                            <SelectItem key={item.adcode} value={item.name}>
                              {item.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              </>
            ) : null}

            <div
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel>遛狗 / 携宠政策</FieldLabel>
                <Select
                  onValueChange={(value) => {
                    if (isDogPolicy(value)) {
                      setDogPolicy(value);
                    }
                  }}
                  value={dogPolicy}
                >
                  <SelectTrigger aria-label="选择携宠政策" className="w-full">
                    <SelectValue>
                      {DOG_POLICY_ITEMS.find((i) => i.value === dogPolicy)
                        ?.label ?? "待人工核实"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {DOG_POLICY_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field>
                <FieldLabel>BD / 合作跟进状态</FieldLabel>
                <Select
                  onValueChange={(value) => {
                    if (isPartnerStatus(value)) {
                      setPartnerStatus(value);
                    }
                  }}
                  value={partnerStatus}
                >
                  <SelectTrigger aria-label="选择合作状态" className="w-full">
                    <SelectValue>
                      {PARTNER_STATUS_ITEMS.find(
                        (i) => i.value === partnerStatus,
                      )?.label ?? "暂不合作"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {PARTNER_STATUS_ITEMS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <div className="grid gap-2 rounded-lg border p-3">
              <span className="text-xs font-medium text-muted-foreground">
                细化标签（公园遛狗 / 洗浴店能力）
              </span>
              <div
                className="
                  grid gap-2.5
                  sm:grid-cols-2
                "
              >
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span>猫咪友好 / 专洗</span>
                  <Switch
                    aria-label="猫咪友好 / 专洗"
                    checked={catFriendly}
                    onCheckedChange={setCatFriendly}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span>支持自助洗宠</span>
                  <Switch
                    aria-label="支持自助洗宠"
                    checked={hasSelfWash}
                    onCheckedChange={setHasSelfWash}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span>可接中大型犬</span>
                  <Switch
                    aria-label="可接中大型犬"
                    checked={acceptsLargeDog}
                    onCheckedChange={setAcceptsLargeDog}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span>含散放 / 宠物草坪</span>
                  <Switch
                    aria-label="含散放 / 宠物草坪"
                    checked={hasOffLeashArea}
                    onCheckedChange={setHasOffLeashArea}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span>配拾便箱 / 饮水点</span>
                  <Switch
                    aria-label="配拾便箱 / 饮水点"
                    checked={hasWasteBag}
                    onCheckedChange={setHasWasteBag}
                  />
                </div>
              </div>
            </div>

            <div
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel htmlFor="place-area">商圈 / 板块</FieldLabel>
                <Input
                  id="place-area"
                  onChange={(event) => {
                    setBusinessArea(event.target.value);
                  }}
                  placeholder="例如：西北旺 / 永丰 / 中关村"
                  value={businessArea}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="place-phone">联系电话</FieldLabel>
                <Input
                  id="place-phone"
                  onChange={(event) => {
                    setPhone(event.target.value);
                  }}
                  placeholder="例如：010-62881234"
                  value={phone}
                />
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="place-address">详细地址</FieldLabel>
              <Input
                id="place-address"
                onChange={(event) => {
                  setAddress(event.target.value);
                }}
                placeholder="街道门牌或公园主入口地址"
                value={address}
              />
            </Field>

            <div
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel htmlFor="place-open-time">
                  营业 / 开放时间
                </FieldLabel>
                <Input
                  id="place-open-time"
                  onChange={(event) => {
                    setOpenTime(event.target.value);
                  }}
                  placeholder="例如：06:00-21:00"
                  value={openTime}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="place-cost">参考消费 / 门票</FieldLabel>
                <Input
                  id="place-cost"
                  onChange={(event) => {
                    setCostText(event.target.value);
                  }}
                  placeholder="例如：免费 / 人均98"
                  value={costText}
                />
              </Field>
            </div>

            <div
              className="
                grid gap-4
                sm:grid-cols-2
              "
            >
              <Field>
                <FieldLabel htmlFor="place-lng">经度（GCJ-02）</FieldLabel>
                <Input
                  id="place-lng"
                  onChange={(event) => {
                    setLongitudeInput(event.target.value);
                  }}
                  placeholder="例如：116.2698"
                  value={longitudeInput}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="place-lat">纬度（GCJ-02）</FieldLabel>
                <Input
                  id="place-lat"
                  onChange={(event) => {
                    setLatitudeInput(event.target.value);
                  }}
                  placeholder="例如：40.0685"
                  value={latitudeInput}
                />
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor="place-parking">
                停车 / 入园入口提示
              </FieldLabel>
              <Input
                id="place-parking"
                onChange={(event) => {
                  setParkingNote(event.target.value);
                }}
                placeholder="例如：南门地面车位充足，早9点前免停"
                value={parkingNote}
              />
            </Field>

            <Field>
              <FieldLabel htmlFor="place-note">
                运营实探备注 / 地推跟进记录
              </FieldLabel>
              <Textarea
                className="min-h-24"
                id="place-note"
                onChange={(event) => {
                  setOperatorNote(event.target.value);
                }}
                placeholder="记录实测遛狗时段、保安要求、或宠物洗浴店老板地推合作意向"
                value={operatorNote}
              />
              <FieldDescription>
                人工保存后，后续重新同步高德或导入公共数据时将自动保留这里的政策与备注。
              </FieldDescription>
            </Field>
          </FieldGroup>
        </div>

        <SheetFooter className="flex-row justify-between border-t pt-4">
          {mode === "edit" && place !== null ? (
            <Button
              disabled={isSaving || isDeleting}
              onClick={() => {
                setDeleteConfirmOpen(true);
              }}
              size="sm"
              type="button"
              variant="destructive"
            >
              <Trash2 className="size-4" />
              删除点位
            </Button>
          ) : (
            <span />
          )}
          <div className="flex items-center gap-2">
            <Button
              disabled={isSaving}
              onClick={onClose}
              type="button"
              variant="outline"
            >
              取消
            </Button>
            <Button disabled={isSaving} type="submit">
              {isSaving ? <Spinner data-icon="inline-start" /> : null}
              {mode === "create" ? "确认新增" : "保存核验标注"}
            </Button>
          </div>
        </SheetFooter>
      </form>

      <AlertDialog
        onOpenChange={setDeleteConfirmOpen}
        open={isDeleteConfirmOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除该点位？</AlertDialogTitle>
            <AlertDialogDescription>
              删除「{place?.name ?? ""}」后不可恢复，若后续重新同步高德 POI
              会重新拉回基础记录。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeleting}
              onClick={() => {
                void handleDelete();
              }}
              variant="destructive"
            >
              {isDeleting ? <Spinner data-icon="inline-start" /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

const PlaceDetailSheet = ({
  mode,
  onOpenChange,
  open,
  place,
}: PlaceDetailSheetProps) => {
  const formKey =
    mode === "create"
      ? "create"
      : `${place?._id ?? "empty"}-${String(place?.updatedAt ?? 0)}`;

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="
          flex w-full flex-col
          sm:max-w-lg
        "
      >
        <SheetHeader>
          <SheetTitle>
            {mode === "create"
              ? "手动新增北京宠物点位"
              : (place?.name ?? "点位核验标注")}
          </SheetTitle>
          <SheetDescription>
            {mode === "create"
              ? "补充高德尚未收录的社区口袋公园、自助洗宠馆或合作门店。"
              : `${place?.district ?? "北京市"} · 标注遛狗政策、洗浴能力与 BD 合作进度`}
          </SheetDescription>
        </SheetHeader>
        {open ? (
          <PlaceFormBody
            key={formKey}
            mode={mode}
            onClose={() => {
              onOpenChange(false);
            }}
            place={place}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
};

export default PlaceDetailSheet;
