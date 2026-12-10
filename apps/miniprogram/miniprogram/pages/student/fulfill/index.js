import { mediaUrl, q, request, upload } from "../../../utils/api.js";
import { decorateTask, fmtTime, tapFeedback } from "../../../utils/format.js";

const SITTER_DISPUTE_CATEGORIES = [
  { label: "门锁/无法入户", value: "ACCESS_ISSUE" },
  { label: "宠物应激/异常", value: "PET_HEALTH_RISK" },
  { label: "与描述严重不符", value: "INFO_MISMATCH" },
  { label: "人身/安全隐患", value: "SAFETY_ALERT" },
];

Page({
  captureCameraOnly(count, onPaths) {
    const options = {
      count,
      mediaType: ["image"],
      sizeType: ["compressed"],
      sourceType: ["camera"],
      success: (result) => {
        const paths = result.tempFiles
          ? result.tempFiles.map((file) => file.tempFilePath)
          : result.tempFilePaths || [];
        onPaths(paths.filter(Boolean));
      },
    };
    if (wx.chooseMedia) {
      wx.chooseMedia(options);
    } else {
      wx.chooseImage(options);
    }
  },

  checkIn() {
    if (this.data.actionLoading) {
      return;
    }
    if (!this.data.arrivePhoto) {
      wx.showToast({ icon: "none", title: "请先用相机现拍 1 张到门照" });
      return;
    }
    tapFeedback();
    wx.showModal({
      confirmColor: "#4E8A6E",
      confirmText: "确认签到",
      content: `系统将核验当前 GPS（需在服务地址 500 米内）并上传到门照，签到后开启至少 ${this.data.minDurationMinutes} 分钟的服务计时。`,
      success: async (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoading: true });
        try {
          const loc = await this.getLocationRequired();
          let arrivePhoto = this.data.arrivePhoto;
          if (!arrivePhoto.url) {
            const uploaded = await upload(arrivePhoto.path);
            arrivePhoto = {
              ...arrivePhoto,
              src: mediaUrl(uploaded.url),
              url: uploaded.path,
            };
            this.setData({ arrivePhoto });
          }
          await request(`/v1/orders/${this.data.id}/checkin`, {
            data: {
              arrivePhoto: arrivePhoto.url,
              dayIndex: 1,
              latitude: loc.latitude,
              longitude: loc.longitude,
            },
            method: "POST",
          });
          wx.showToast({ icon: "success", title: "到门签到成功，已开始计时" });
          this.setData({ arrivePhoto: null });
          await this.loadOrder(false);
        } catch (error) {
          wx.showToast({ icon: "none", title: error.message });
        } finally {
          this.setData({ actionLoading: false });
        }
      },
      title: "核验定位并到门签到",
    });
  },

  chooseArrivePhoto() {
    tapFeedback();
    this.captureCameraOnly(1, (paths) => {
      if (!paths.length) {
        return;
      }
      this.setData({ arrivePhoto: { path: paths[0], src: paths[0], url: "" } });
    });
  },

  chooseLeavePhoto() {
    tapFeedback();
    this.captureCameraOnly(1, (paths) => {
      if (!paths.length) {
        return;
      }
      this.setData({ leavePhoto: { path: paths[0], src: paths[0], url: "" } });
    });
  },

  choosePhotos() {
    const remaining = Math.max(0, 6 - this.data.photos.length);
    if (!remaining) {
      wx.showToast({ icon: "none", title: "最多现拍 6 张过程凭证" });
      return;
    }
    tapFeedback();
    this.captureCameraOnly(remaining, (paths) => {
      const photos = this.data.photos.concat(
        paths.map((path) => ({ path, src: path, url: "" })),
      );
      this.setData({ photos });
    });
  },

  closeChat() {
    this.setData({ showChat: false });
  },

  closeDisputeSheet() {
    this.setData({ showDispute: false });
  },

  complete() {
    if (this.data.actionLoading) {
      return;
    }
    if (!this.data.canSubmitLeave) {
      wx.showToast({
        icon: "none",
        title: `停留未满 ${this.data.minDurationMinutes} 分钟，还需 ${this.data.remainClockText}`,
      });
      return;
    }
    if (this.data.photos.length < 2) {
      wx.showToast({ icon: "none", title: "请用相机现拍至少 2 张过程实拍" });
      return;
    }
    if (!this.data.leavePhoto) {
      wx.showToast({
        icon: "none",
        title: "离场前请用相机现拍 1 张关门/反锁照",
      });
      return;
    }
    tapFeedback();
    wx.showModal({
      confirmColor: "#4E8A6E",
      confirmText: "确认离场提交",
      content:
        "请确认宠物安全在室内、水粮清洁妥当且家门已反锁。系统将核验离场 GPS 并提交可信履约报告。",
      success: async (result) => {
        if (!result.confirm) {
          return;
        }
        this.setData({ actionLoading: true });
        try {
          const loc = await this.getLocationRequired();
          const photos = this.data.photos.slice();
          for (let index = 0; index < photos.length; index += 1) {
            if (!photos[index].url) {
              const uploaded = await upload(photos[index].path);
              photos[index] = {
                ...photos[index],
                src: mediaUrl(uploaded.url),
                url: uploaded.path,
              };
              this.setData({ photos });
            }
          }
          let leavePhoto = this.data.leavePhoto;
          if (!leavePhoto.url) {
            const uploaded = await upload(leavePhoto.path);
            leavePhoto = {
              ...leavePhoto,
              src: mediaUrl(uploaded.url),
              url: uploaded.path,
            };
            this.setData({ leavePhoto });
          }
          const checklistDone = this.data.checklistItems
            .filter((i) => i.done)
            .map((i) => i.label);
          await request(`/v1/orders/${this.data.id}/complete`, {
            data: {
              checklistDone,
              leaveLatitude: loc.latitude,
              leaveLongitude: loc.longitude,
              leavePhoto: leavePhoto.url,
              photos: photos.map((photo) => photo.url).filter(Boolean),
            },
            method: "POST",
          });
          this.stopServiceTimer();
          wx.showToast({ icon: "success", title: "可信履约报告已提交" });
          this.setData({ leavePhoto: null, photos: [] });
          await this.loadOrder(false);
        } catch (error) {
          wx.showToast({ icon: "none", title: error.message });
        } finally {
          this.setData({ actionLoading: false });
        }
      },
      title: "核验离场并提交完工",
    });
  },

  data: {
    actionLoading: false,
    arrivePhoto: null,
    canSubmitLeave: false,
    chatDraft: "",
    chatSending: false,
    checkedCount: 0,
    checklistItems: [],
    checklistSyncing: false,
    disputeCategories: SITTER_DISPUTE_CATEGORIES,
    disputeCategory: "ACCESS_ISSUE",
    disputeDesc: "",
    elapsedClockText: "00:00",
    elapsedSec: 0,
    evidence: [],
    id: "",
    leavePhoto: null,
    loading: true,
    messages: [],
    minDurationClockText: "20:00",
    minDurationMinutes: 20,
    minDurationSec: 1200,
    photos: [],
    remainClockText: "20:00",
    remainSec: 1200,
    showChat: false,
    showDispute: false,
    task: null,
    timerPercent: 0,
  },

  getLocationRequired() {
    return new Promise((resolve, reject) => {
      wx.getLocation({
        fail: () => {
          wx.showModal({
            confirmColor: "#4E8A6E",
            confirmText: "去开启",
            content:
              "上门签到与离场需核验现场 GPS 定位（500 米内），请在设置中允许使用位置信息。",
            success: (modalRes) => {
              if (modalRes.confirm) {
                wx.openSetting();
              }
            },
            title: "需要开启位置权限",
          });
          reject(new Error("未获取到现场定位，请开启位置权限后重试"));
        },
        highAccuracyExpireTime: 5000,
        isHighAccuracy: true,
        success: (res) =>
          resolve({ latitude: res.latitude, longitude: res.longitude }),
        type: "gcj02",
      });
    });
  },

  async loadMessages() {
    try {
      const messages = await request(`/v1/orders/${this.data.id}/messages`);
      this.setData({ messages: messages || [] });
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  async loadOrder(showLoading = true) {
    if (showLoading) {
      this.setData({ loading: true });
    }
    try {
      const task = await request(
        `/v1/orders/${this.data.id}?${q({ role: "student" })}`,
      );
      const decorated = decorateTask(task);
      const evidence = (decorated.photos || []).map((url) => ({
        path: String(url).split("?")[0],
        url,
      }));
      const serverDoneMap = {};
      const serverDone =
        (decorated.fulfillment && decorated.fulfillment.checklistDone) || [];
      for (const label of serverDone) {
        serverDoneMap[label] = true;
      }
      const prevMap = {};
      for (const item of this.data.checklistItems) {
        prevMap[item.label] = item.done;
      }
      const autoDone =
        ["COMPLETED", "PENDING_CONFIRM", "SETTLED"].includes(
          decorated.status,
        ) && serverDone.length === 0;
      const checklistItems = (decorated.checklist || []).map((label) => ({
        done: autoDone || Boolean(serverDoneMap[label] || prevMap[label]),
        label,
      }));
      const checkedCount = checklistItems.filter((i) => i.done).length;
      const minDurationSec = decorated.fulfillment
        ? decorated.fulfillment.minDurationSeconds
        : 1200;
      this.setData({
        checkedCount,
        checklistItems,
        evidence,
        loading: false,
        minDurationClockText: fmtTime(minDurationSec),
        minDurationMinutes: Math.max(1, Math.round(minDurationSec / 60)),
        minDurationSec,
        task: decorated,
      });
      if (decorated.status === "IN_SERVICE") {
        this.startServiceTimer(decorated);
      } else {
        this.stopServiceTimer();
      }
    } catch (error) {
      this.setData({ loading: false });
      wx.showToast({ icon: "none", title: error.message });
    }
  },

  noop() {},

  onChatInput(event) {
    this.setData({ chatDraft: event.detail.value });
  },

  onDisputeInput(event) {
    this.setData({ disputeDesc: event.detail.value });
  },

  onEvidenceImageError() {
    const now = Date.now();
    if (this.evidenceRefreshAt && now - this.evidenceRefreshAt < 60000) {
      return;
    }
    this.evidenceRefreshAt = now;
    this.loadOrder(false);
  },

  onHide() {
    this.stopServiceTimer();
  },

  onLoad(options) {
    if (!options.id) {
      wx.showToast({ icon: "none", title: "缺少订单编号" });
      return;
    }
    this.setData({ id: options.id });
    this.loadOrder();
  },

  onShow() {
    if (this.data.task) {
      this.loadOrder(false);
    }
  },

  onUnload() {
    this.stopServiceTimer();
  },

  async openChat() {
    tapFeedback();
    this.setData({ showChat: true });
    await this.loadMessages();
  },

  openDisputeSheet() {
    tapFeedback();
    this.setData({ showDispute: true });
  },

  previewArrivePhoto() {
    const photo = this.data.arrivePhoto;
    if (!photo || !photo.src) {
      return;
    }
    wx.previewImage({ current: photo.src, urls: [photo.src] });
  },

  previewLeavePhoto() {
    const photo = this.data.leavePhoto;
    if (!photo || !photo.src) {
      return;
    }
    wx.previewImage({ current: photo.src, urls: [photo.src] });
  },

  previewPhoto(event) {
    wx.previewImage({
      current: event.currentTarget.dataset.src,
      urls: this.data.photos.map((photo) => photo.src),
    });
  },

  previewProof(event) {
    const current = event.currentTarget.dataset.src;
    const task = this.data.task;
    const urls =
      task &&
      task.fulfillment &&
      task.fulfillment.allProofPhotos &&
      task.fulfillment.allProofPhotos.length
        ? task.fulfillment.allProofPhotos
        : this.data.evidence.map((photo) => photo.url);
    if (!urls.length) {
      return;
    }
    wx.previewImage({ current, urls });
  },

  removeArrivePhoto() {
    this.setData({ arrivePhoto: null });
  },

  removeLeavePhoto() {
    this.setData({ leavePhoto: null });
  },

  removePhoto(event) {
    const index = Number(event.currentTarget.dataset.index);
    const photos = this.data.photos.slice();
    photos.splice(index, 1);
    this.setData({ photos });
  },

  selectDisputeCategory(event) {
    this.setData({ disputeCategory: event.currentTarget.dataset.value });
  },

  async sendChat() {
    const content = this.data.chatDraft.trim();
    if (!content || this.data.chatSending) {
      return;
    }
    this.setData({ chatSending: true });
    try {
      await request(`/v1/orders/${this.data.id}/messages`, {
        data: { content },
        method: "POST",
      });
      this.setData({ chatDraft: "" });
      await this.loadMessages();
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
    } finally {
      this.setData({ chatSending: false });
    }
  },

  startServiceTimer(task) {
    this.stopServiceTimer();
    if (!task || task.status !== "IN_SERVICE") {
      return;
    }
    const update = () => {
      const proof = task.fulfillment || {};
      const minSec = Math.max(60, Number(proof.minDurationSeconds || 1200));
      const strict = proof.strictVerified !== false;
      let elapsed = Math.max(0, Number(proof.durationSeconds || 0));
      if (proof.arrivedAt) {
        const arrivedMs = new Date(proof.arrivedAt).getTime();
        if (Number.isFinite(arrivedMs)) {
          elapsed = Math.max(0, Math.floor((Date.now() - arrivedMs) / 1000));
        }
      }
      const remain = Math.max(0, minSec - elapsed);
      const percent = Math.min(100, Math.round((elapsed / minSec) * 100));
      const canSubmitLeave = !strict || remain === 0;
      this.setData({
        canSubmitLeave,
        elapsedClockText: fmtTime(elapsed),
        elapsedSec: elapsed,
        minDurationClockText: fmtTime(minSec),
        minDurationMinutes: Math.max(1, Math.round(minSec / 60)),
        minDurationSec: minSec,
        remainClockText: fmtTime(remain),
        remainSec: remain,
        timerPercent: percent,
      });
    };
    update();
    this._serviceTimer = setInterval(update, 1000);
  },

  stopServiceTimer() {
    if (this._serviceTimer) {
      clearInterval(this._serviceTimer);
      this._serviceTimer = null;
    }
  },

  async submitDispute() {
    const description = this.data.disputeDesc.trim();
    if (!description) {
      wx.showToast({ icon: "none", title: "请描述现场异常情况" });
      return;
    }
    if (this.data.actionLoading) {
      return;
    }
    this.setData({ actionLoading: true });
    try {
      await request(`/v1/orders/${this.data.id}/disputes`, {
        data: { category: this.data.disputeCategory, description },
        method: "POST",
      });
      this.setData({ disputeDesc: "", showDispute: false });
      wx.showToast({ icon: "success", title: "异常已上报，客服介入中" });
      await this.loadOrder(false);
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message });
    } finally {
      this.setData({ actionLoading: false });
    }
  },

  async toggleCheckItem(event) {
    if (!this.data.task || this.data.task.status !== "IN_SERVICE") {
      return;
    }
    tapFeedback();
    const index = Number(event.currentTarget.dataset.index);
    const checklistItems = this.data.checklistItems.map((item, i) =>
      i === index ? { ...item, done: !item.done } : item,
    );
    const checkedCount = checklistItems.filter((i) => i.done).length;
    const checklistDone = checklistItems
      .filter((i) => i.done)
      .map((i) => i.label);
    this.setData({ checkedCount, checklistItems, checklistSyncing: true });
    try {
      await request(`/v1/orders/${this.data.id}/checklist`, {
        data: { checklistDone, dayIndex: 1 },
        method: "POST",
      });
    } catch (error) {
      wx.showToast({ icon: "none", title: error.message || "清单同步失败" });
    } finally {
      this.setData({ checklistSyncing: false });
    }
  },
});
