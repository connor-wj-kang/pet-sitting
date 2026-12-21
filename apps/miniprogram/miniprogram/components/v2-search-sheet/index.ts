import type { PetSpecies, SitterVisit } from "../../utils/v2/types.js";

import { tapFeedback } from "../../utils/format.js";
import { formatCnDate } from "../../utils/v2/calendar.js";
import { filterVisitsByQuery } from "../../utils/v2/schedule-helpers.js";
import { getSystemTheme, subscribeThemeChange } from "../../utils/wx-compat.js";

type Row = {
  ar: string;
  dl: string;
  dn: boolean;
  id: string;
  ow: string;
  pt: string;
  pu: string;
  sp: PetSpecies;
  st: string;
  sv: string;
};
type Tap = WechatMiniprogram.TouchEvent<object, object, { id?: string }>;

const list = <T>(): T[] => [];
const mapRows = (xs: readonly SitterVisit[], q: string): Row[] =>
  filterVisitsByQuery(xs, q).map((v) => ({
    ar: v.area,
    dl: formatCnDate(v.date),
    dn: v.status === "done",
    id: v.id,
    ow: v.owner,
    pt: v.pet,
    pu: v.photoUrl,
    sp: v.species,
    st: v.start,
    sv: v.service,
  }));
const ph = (t = getSystemTheme()) =>
  t === "dark" ? "color: #a89d93;" : "color: #786b62;";
const unsubs = new WeakMap<object, () => void>();

Component({
  data: { ph: ph(), q: "", rows: list<Row>() },
  lifetimes: {
    attached() {
      this.setData({ ph: ph() });
      unsubs.set(
        this,
        subscribeThemeChange((t) => {
          this.setData({ ph: ph(t) });
        }),
      );
    },
    detached() {
      unsubs.get(this)?.();
      unsubs.delete(this);
    },
  },
  methods: {
    onClear() {
      this.setData({ q: "", rows: mapRows(this.data.visits, "") });
    },
    onClose() {
      this.triggerEvent("close");
    },
    onInput(e: WechatMiniprogram.Input) {
      const q = e.detail.value;
      this.setData({ q, rows: mapRows(this.data.visits, q) });
    },
    onTap(e: Tap) {
      const visitId = e.currentTarget.dataset.id;

      if (visitId) {
        tapFeedback();
        this.triggerEvent("openvisit", { visitId });
      }
    },
  },
  observers: {
    open(o: boolean) {
      if (o) {
        this.onClear();
      }
    },
    visits(v: SitterVisit[]) {
      if (this.data.open) {
        this.setData({ rows: mapRows(v, this.data.q) });
      }
    },
  },
  properties: {
    open: { type: Boolean, value: false },
    visits: { type: Array, value: list<SitterVisit>() },
  },
});
