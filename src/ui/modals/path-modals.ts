import { App, Modal, TFolder, TFile, setIcon } from "obsidian";
import type StoneGatePlugin from "../../main";
import { ProtectedPath } from "../../types";
import { PasswordModal, ConfirmPasswordModal } from "./password-modal";
import { createPathFormFields, PathEntry, rankVaultPathMatches } from "./path-form";
import { hasCorruptedCredential, isRootPath, normalizeProtectedPath } from "../../utils/paths";
import { applyDirection, resolveOwnerDocument } from "../../utils/dom";
import { isRtlLocale, t } from "../../i18n";

let pathIdCounter = 0;

function generatePathId(): string {
  pathIdCounter += 1;
  return `path-${Date.now()}-${pathIdCounter.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export class AddPathModal extends Modal {
  plugin: StoneGatePlugin;
  onSubmit: (success: boolean) => void;
  private doc: Document | null = null;
  private handleOutsideClick?: (e: MouseEvent) => void;

  constructor(app: App, plugin: StoneGatePlugin, onSubmit: (success: boolean) => void) {
    super(app);
    this.plugin = plugin;
    this.onSubmit = onSubmit;
  }

  onOpen() {
    this.doc = resolveOwnerDocument();
    const { contentEl } = this;
    contentEl.empty();
    applyDirection(contentEl, isRtlLocale());
    contentEl.createEl("h2", { text: t("modals.path.addTitle") });

    // Path Input with Autocomplete
    const pathWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    pathWrapper.createEl("label", { text: t("modals.path.pathLabel") });

    const pathInput = pathWrapper.createEl("input", {
      type: "text",
      attr: { placeholder: t("modals.path.pathPlaceholder") },
    });

    const dropdown = pathWrapper.createDiv("sg-autocomplete-dropdown");
    dropdown.hide();

    // Pre-compute lowercase paths once per modal open.
    const allEntries: PathEntry[] = [
      { path: "/", lowerPath: "/", type: "vault" },
      ...this.app.vault
        .getAllFolders()
        .map((f) => ({ path: f.path, lowerPath: f.path.toLowerCase(), type: "folder" as const })),
      ...this.app.vault
        .getFiles()
        .map((f) => ({ path: f.path, lowerPath: f.path.toLowerCase(), type: "file" as const })),
    ];

    let selectedIndex = -1;
    let currentMatches: PathEntry[] = [];
    let items: HTMLElement[] = [];
    let applyHighlight = () => {};

    let tempHash: string | undefined = undefined;
    let tempSalt: string | undefined = undefined;

    const form = createPathFormFields(contentEl, {
      isRoot: false,
      mode: "add",
      renderBeforeHint: (container) => {
        const pwdBtn = container.createEl("button", {
          text: t("modals.path.setPasswordOptionalButton"),
          cls: "sg-path-password-btn",
        });
        pwdBtn.addEventListener("click", () => {
          new PasswordModal(
            this.app,
            this.plugin,
            undefined,
            undefined,
            t("targets.pathPassword"),
            (success, hash, salt) => {
              if (success && hash && salt) {
                tempHash = hash;
                tempSalt = salt;
                pwdBtn.textContent = t("modals.path.passwordSetButton");
              }
            }
          ).open();
        });
      },
    });

    const syncGhostAvailability = () => {
      const rootSelected = pathInput.value.trim().length > 0 && isRootPath(pathInput.value);
      form.syncRootState(rootSelected);
    };

    const updateDropdown = () => {
      syncGhostAvailability();
      dropdown.empty();
      items = [];
      const matches = rankVaultPathMatches(allEntries, pathInput.value, 8);

      currentMatches = matches;
      selectedIndex = matches.length > 0 ? 0 : -1;

      if (matches.length > 0) {
        dropdown.show();
        for (const match of matches) {
          const item = dropdown.createDiv({ cls: "sg-autocomplete-item" });
          const iconSpan = item.createSpan({ cls: "sg-path-type-icon" });
          setIcon(iconSpan, match.type === "vault" ? "home" : match.type === "folder" ? "folder" : "file");
          item.createSpan({ text: match.path === "/" ? t("modals.path.vaultRootOption") : match.path });
          item.addEventListener("click", () => {
            pathInput.value = match.path;
            dropdown.hide();
            currentMatches = [];
            selectedIndex = -1;
            syncGhostAvailability();
          });
          items.push(item);
        }
        applyHighlight = () => {
          items.forEach((el, i) => el.toggleClass("sg-autocomplete-item-active", i === selectedIndex));
        };
        applyHighlight();
      } else {
        dropdown.hide();
        currentMatches = [];
        selectedIndex = -1;
      }
    };

    pathInput.addEventListener("input", updateDropdown);

    const submitBtn = contentEl.createEl("button", {
      text: t("common.add"),
      cls: "mod-cta sg-modal-submit-btn",
    });

    const submit = async () => {
      form.errorEl.textContent = "";
      const rawPathVal = pathInput.value.trim();
      const labelVal = form.labelInput.value.trim();
      const timeoutVal = parseFloat(form.timeoutInput.value);

      if (!rawPathVal) {
        form.errorEl.textContent = t("modals.path.emptyPathError");
        return;
      }

      if (isNaN(timeoutVal) || timeoutVal < 0) {
        form.errorEl.textContent = t("modals.path.invalidTimeoutError");
        return;
      }

      const normalized = normalizeProtectedPath(rawPathVal);
      const isRoot = isRootPath(normalized);
      const existingFile = isRoot ? null : this.app.vault.getAbstractFileByPath(normalized);
      const canonicalPath = existingFile ? normalizeProtectedPath(existingFile.path) : normalized;

      if (
        this.plugin.settings.protectedPaths.some(
          (p) => normalizeProtectedPath(p.path) === canonicalPath
        )
      ) {
        form.errorEl.textContent = t("modals.path.duplicatePathError");
        return;
      }

      const enableGhostMode = isRoot ? false : form.ghostToggle.checked;

      this.plugin.settings.protectedPaths.push({
        id: generatePathId(),
        path: canonicalPath,
        label: labelVal || undefined,
        timeoutMinutes: timeoutVal,
        passwordHash: tempHash,
        passwordSalt: tempSalt,
        passwordHint: form.hintInput.value.trim() || undefined,
        showHint: form.showHintToggle.checked,
        enableGhostMode,
        showInUnlockMenu: enableGhostMode ? true : form.menuToggle.checked,
      });

      await this.plugin.saveSettings();
      this.onSubmit(true);
      this.close();
    };

    pathInput.addEventListener("keydown", (e: KeyboardEvent) => {
      const isDropdownVisible = dropdown.style.display !== "none" && currentMatches.length > 0;

      if (isDropdownVisible && e.key === "ArrowDown") {
        e.preventDefault();
        selectedIndex = Math.min(selectedIndex + 1, currentMatches.length - 1);
        applyHighlight();
        items[selectedIndex]?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (isDropdownVisible && e.key === "ArrowUp") {
        e.preventDefault();
        selectedIndex = Math.max(selectedIndex - 1, 0);
        applyHighlight();
        items[selectedIndex]?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (isDropdownVisible && e.key === "Enter" && selectedIndex >= 0) {
        e.preventDefault();
        const chosen = currentMatches[selectedIndex];
        pathInput.value = chosen.path;
        dropdown.hide();
        currentMatches = [];
        selectedIndex = -1;
        syncGhostAvailability();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    });

    submitBtn.addEventListener("click", () => {
      void submit();
    });
    form.bindEnterSubmit(() => {
      void submit();
    });

    // Close dropdown when clicking outside (bound to the captured document so cleanup never leaks).
    this.handleOutsideClick = (e: MouseEvent) => {
      if (!pathWrapper.contains(e.target as Node)) {
        dropdown.hide();
        currentMatches = [];
        selectedIndex = -1;
      }
    };
    this.doc.addEventListener("click", this.handleOutsideClick);

    window.setTimeout(() => pathInput.focus(), 50);
  }

  onClose() {
    if (this.handleOutsideClick && this.doc) {
      this.doc.removeEventListener("click", this.handleOutsideClick);
      this.handleOutsideClick = undefined;
    }
    this.doc = null;
    this.contentEl.empty();
  }
}

export class EditPathModal extends Modal {
  plugin: StoneGatePlugin;
  pathObj: ProtectedPath;
  private readonly pathId: string;
  onSubmit: (success: boolean) => void;

  constructor(app: App, plugin: StoneGatePlugin, pathObj: ProtectedPath, onSubmit: (success: boolean) => void) {
    super(app);
    this.plugin = plugin;
    this.pathObj = pathObj;
    this.pathId = pathObj.id;
    this.onSubmit = onSubmit;
  }

  /**
   * Always resolves the live ProtectedPath inside `plugin.settings.protectedPaths`.
   * `saveSettings()` replaces array items with freshly validated clones, so keeping a stale
   * `this.pathObj` reference after a credential change would silently discard later form edits.
   */
  private getLivePath(): ProtectedPath | undefined {
    const live = this.plugin.settings.protectedPaths.find((p) => p.id === this.pathId);
    if (live) {
      this.pathObj = live;
    }
    return live;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    applyDirection(contentEl, isRtlLocale());
    contentEl.createEl("h2", { text: t("modals.path.editTitle") });

    const initialPath = this.getLivePath() ?? this.pathObj;
    const isRoot = isRootPath(initialPath.path);
    const abstractFile = isRoot ? null : this.app.vault.getAbstractFileByPath(initialPath.path);
    const iconName = isRoot
      ? "home"
      : abstractFile instanceof TFolder
        ? "folder"
        : abstractFile instanceof TFile
          ? "file"
          : "help-circle";

    const pathLine = contentEl.createEl("p");
    pathLine.createSpan({ text: t("modals.path.pathPrefix") });
    const iconSpan = pathLine.createSpan({ cls: "sg-path-type-icon" });
    setIcon(iconSpan, iconName);
    pathLine.createSpan({ text: isRoot ? t("modals.path.vaultRootOption") : initialPath.path });

    let pwdControls: HTMLElement | null = null;

    const renderPasswordControls = () => {
      if (!pwdControls) return;
      pwdControls.empty();

      const livePath = this.getLivePath();
      if (!livePath) return;

      const hasPathPassword = Boolean(livePath.passwordHash || livePath.passwordSalt);

      const pwdBtn = pwdControls.createEl("button", {
        text: hasPathPassword
          ? t("modals.path.changePathPasswordButton")
          : t("modals.path.setPathPasswordButton"),
      });
      pwdBtn.addEventListener("click", () => {
        const current = this.getLivePath();
        if (!current) {
          this.close();
          return;
        }
        new PasswordModal(
          this.app,
          this.plugin,
          current.passwordHash,
          current.passwordSalt,
          t("targets.pathPassword"),
          (success, hash, salt) => {
            void (async () => {
              if (success && hash && salt) {
                const target = this.getLivePath();
                if (!target) {
                  this.close();
                  return;
                }
                target.passwordHash = hash;
                target.passwordSalt = salt;
                await this.plugin.saveSettings();
                // Re-fetch live reference and update buttons in place so unsaved form fields stay intact.
                renderPasswordControls();
                this.onSubmit(true);
              }
            })();
          }
        ).open();
      });

      if (hasPathPassword) {
        const pathPwdCorrupted = hasCorruptedCredential(livePath.passwordHash, livePath.passwordSalt);
        const rmPwdBtn = pwdControls.createEl("button", {
          text: t("modals.path.removePathPasswordButton"),
          cls: "mod-warning",
        });
        rmPwdBtn.addEventListener("click", () => {
          const current = this.getLivePath();
          if (!current) {
            this.close();
            return;
          }
          // If path password is corrupted, allow removing it after confirming Master Password.
          const confirmHash = pathPwdCorrupted ? undefined : current.passwordHash;
          const confirmSalt = pathPwdCorrupted ? undefined : current.passwordSalt;
          const confirmLabel = pathPwdCorrupted
            ? t("targets.masterPassword")
            : t("targets.pathPassword");
          new ConfirmPasswordModal(
            this.app,
            this.plugin,
            confirmHash,
            confirmSalt,
            confirmLabel,
            (success) => {
              void (async () => {
                if (success) {
                  const target = this.getLivePath();
                  if (!target) {
                    this.close();
                    return;
                  }
                  target.passwordHash = undefined;
                  target.passwordSalt = undefined;
                  await this.plugin.saveSettings();
                  renderPasswordControls();
                  this.onSubmit(true);
                }
              })();
            }
          ).open();
        });
      }
    };

    const form = createPathFormFields(contentEl, {
      isRoot,
      mode: "edit",
      initial: {
        label: initialPath.label || "",
        timeoutValue: String(initialPath.timeoutMinutes),
        enableGhostMode: initialPath.enableGhostMode,
        showInUnlockMenu: initialPath.showInUnlockMenu,
        passwordHint: initialPath.passwordHint || "",
        showHint: initialPath.showHint,
      },
      renderBeforeHint: (container) => {
        pwdControls = container.createDiv("sg-modal-button-row-left");
        renderPasswordControls();
      },
    });

    const controls = contentEl.createDiv("sg-modal-button-row-right");

    const submitBtn = controls.createEl("button", { text: t("common.save"), cls: "mod-cta" });
    const cancelBtn = controls.createEl("button", { text: t("common.cancel") });

    const submit = async () => {
      form.errorEl.textContent = "";
      const labelVal = form.labelInput.value.trim();
      const timeoutVal = parseFloat(form.timeoutInput.value);

      if (isNaN(timeoutVal) || timeoutVal < 0) {
        form.errorEl.textContent = t("modals.path.invalidTimeoutError");
        return;
      }

      const livePath = this.getLivePath();
      if (!livePath) {
        this.close();
        return;
      }

      livePath.label = labelVal || undefined;
      livePath.timeoutMinutes = timeoutVal;
      livePath.passwordHint = form.hintInput.value.trim() || undefined;
      livePath.showHint = form.showHintToggle.checked;
      livePath.enableGhostMode = isRoot ? false : form.ghostToggle.checked;
      livePath.showInUnlockMenu = livePath.enableGhostMode ? true : form.menuToggle.checked;

      await this.plugin.saveSettings();
      this.plugin.lockManager?.updateGhostModeStyles?.();
      this.onSubmit(true);
      this.close();
    };

    submitBtn.addEventListener("click", () => {
      void submit();
    });
    cancelBtn.addEventListener("click", () => this.close());
    form.bindEnterSubmit(() => {
      void submit();
    });

    window.setTimeout(() => form.labelInput.focus(), 50);
  }

  onClose() {
    this.contentEl.empty();
  }
}
