import { App, Modal, TFolder, TFile, setIcon } from "obsidian";
import type StoneGatePlugin from "../../main";
import { ProtectedPath } from "../../types";
import { PasswordModal, ConfirmPasswordModal } from "./password-modal";
import { hasCorruptedCredential, isRootPath, normalizeProtectedPath } from "../../utils/paths";
import { t } from "../../i18n";

type PathEntry = { path: string; type: "vault" | "folder" | "file" };

export class AddPathModal extends Modal {
  plugin: StoneGatePlugin;
  onSubmit: (success: boolean) => void;
  private handleOutsideClick?: (e: MouseEvent) => void;

  constructor(app: App, plugin: StoneGatePlugin, onSubmit: (success: boolean) => void) {
    super(app);
    this.plugin = plugin;
    this.onSubmit = onSubmit;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("modals.path.addTitle") });

    // Path Input with Autocomplete
    const pathWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    pathWrapper.createEl("label", { text: t("modals.path.pathLabel") });
    
    const pathInput = pathWrapper.createEl("input", { type: "text", attr: { placeholder: t("modals.path.pathPlaceholder") } });
    
    const dropdown = pathWrapper.createDiv("sg-autocomplete-dropdown");
    dropdown.hide();

    const allEntries: PathEntry[] = [
      { path: "/", type: "vault" },
      ...this.app.vault.getAllFolders().map(f => ({ path: f.path, type: "folder" as const })),
      ...this.app.vault.getFiles().map(f => ({ path: f.path, type: "file" as const })),
    ];
    
    let selectedIndex = -1;
    let currentMatches: PathEntry[] = [];
    let items: HTMLElement[] = [];
    let applyHighlight = () => {};

    const syncGhostAvailability = () => {
      const rootSelected = pathInput.value.trim().length > 0 && isRootPath(pathInput.value);
      if (rootSelected) {
        ghostToggle.checked = false;
        ghostToggle.disabled = true;
        menuToggle.disabled = false;
      } else {
        ghostToggle.disabled = false;
      }
    };

    const updateDropdown = () => {
      syncGhostAvailability();
      dropdown.empty();
      items = [];
      const rawQuery = pathInput.value.toLowerCase().trim();
      const query = rawQuery.replace(/^\/+/, "");
      const matches = allEntries.filter(entry => {
        const searchableText = entry.path === "/" ? `${t("common.vault").toLowerCase()} vault /` : entry.path.toLowerCase();
        return searchableText.includes(query) || (rawQuery.length > 0 && searchableText.includes(rawQuery));
      }).slice(0, 8);
      
      currentMatches = matches;
      selectedIndex = matches.length > 0 ? 0 : -1;

      if (matches.length > 0 && rawQuery.length > 0) {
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

    // Label Input
    const labelWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    labelWrapper.createEl("label", { text: t("modals.path.friendlyLabelOptional") });
    const labelInput = labelWrapper.createEl("input", { type: "text", attr: { placeholder: t("modals.path.friendlyLabelPlaceholder") } });

    // Timeout Input
    const timeoutWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    timeoutWrapper.createEl("label", { text: t("modals.path.timeoutLabel") });
    const timeoutInput = timeoutWrapper.createEl("input", { type: "number", attr: { placeholder: t("modals.path.timeoutPlaceholderAdd"), step: "any", min: "0" } });
    timeoutInput.value = "3";

    // Ghost mode toggle
    const ghostWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
    const ghostToggle = ghostWrapper.createEl("input", { type: "checkbox" });
    const ghostLabel = ghostWrapper.createEl("span", { text: t("modals.path.enableGhostMode") });
    ghostLabel.addEventListener("click", () => {
      if (!ghostToggle.disabled) {
        ghostToggle.click();
      }
    });

    // Show in Unlock Menu toggle
    const menuWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
    const menuToggle = menuWrapper.createEl("input", { type: "checkbox" });
    const menuLabel = menuWrapper.createEl("span", { text: t("modals.path.showInUnlockMenu") });
    menuLabel.addEventListener("click", () => {
      if (!menuToggle.disabled) {
        menuToggle.click();
      }
    });

    // Description text for the new toggle
    contentEl.createEl("p", {
      text: t("modals.path.showInUnlockMenuDesc"),
      cls: "sg-modal-desc-small"
    });

    // Enforce dependency logic
    ghostToggle.addEventListener("change", () => {
      if (ghostToggle.checked) {
        menuToggle.checked = true;
        menuToggle.disabled = true;
      } else {
        menuToggle.disabled = false;
      }
    });

    // Set path password
    let tempHash: string | undefined = undefined;
    let tempSalt: string | undefined = undefined;
    const pwdBtn = contentEl.createEl("button", { text: t("modals.path.setPasswordOptionalButton"), cls: "sg-path-password-btn" });
    pwdBtn.addEventListener("click", () => {
      new PasswordModal(this.app, this.plugin, undefined, undefined, t("targets.pathPassword"), (success, hash, salt) => {
        if (success && hash && salt) {
          tempHash = hash;
          tempSalt = salt;
          pwdBtn.textContent = t("modals.path.passwordSetButton");
        }
      }).open();
    });

    // Hint Section (placed below password button)
    const hintWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    hintWrapper.createEl("label", { text: t("modals.path.passwordHintOptional") });
    const hintInput = hintWrapper.createEl("input", { type: "text", attr: { placeholder: t("common.hintPlaceholder") } });

    const toggleWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
    const showHintToggle = toggleWrapper.createEl("input", { type: "checkbox" });
    const showHintLabel = toggleWrapper.createEl("span", { text: t("modals.path.showHintOnLockScreen") });
    showHintLabel.addEventListener("click", () => showHintToggle.click());

    const errorEl = contentEl.createDiv("sg-error");

    const submitBtn = contentEl.createEl("button", { text: t("common.add"), cls: "mod-cta sg-modal-submit-btn" });

    const submit = async () => {
      errorEl.textContent = "";
      const rawPathVal = pathInput.value.trim();
      const labelVal = labelInput.value.trim();
      const timeoutVal = parseFloat(timeoutInput.value);

      if (!rawPathVal) {
        errorEl.textContent = t("modals.path.emptyPathError");
        return;
      }
      
      if (isNaN(timeoutVal) || timeoutVal < 0) {
        errorEl.textContent = t("modals.path.invalidTimeoutError");
        return;
      }

      const normalized = normalizeProtectedPath(rawPathVal);
      const isRoot = isRootPath(normalized);
      const existingFile = isRoot ? null : this.app.vault.getAbstractFileByPath(normalized);
      const canonicalPath = existingFile ? normalizeProtectedPath(existingFile.path) : normalized;
      
      if (this.plugin.settings.protectedPaths.some(p => normalizeProtectedPath(p.path) === canonicalPath)) {
        errorEl.textContent = t("modals.path.duplicatePathError");
        return;
      }

      const enableGhostMode = isRoot ? false : ghostToggle.checked;

      this.plugin.settings.protectedPaths.push({
        id: "path-" + Date.now(),
        path: canonicalPath,
        label: labelVal || undefined,
        timeoutMinutes: timeoutVal,
        passwordHash: tempHash,
        passwordSalt: tempSalt,
        passwordHint: hintInput.value.trim() || undefined,
        showHint: showHintToggle.checked,
        enableGhostMode,
        showInUnlockMenu: enableGhostMode ? true : menuToggle.checked
      });
      
      await this.plugin.saveSettings();
      this.onSubmit(true);
      this.close();
    };

    submitBtn.addEventListener("click", () => { void submit(); });
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    };
    labelInput.addEventListener("keydown", handleKey);
    timeoutInput.addEventListener("keydown", handleKey);

    // Close dropdown when clicking outside
    this.handleOutsideClick = (e: MouseEvent) => {
      if (!pathWrapper.contains(e.target as Node)) {
        dropdown.hide();
        currentMatches = [];
        selectedIndex = -1;
      }
    };
    activeDocument.addEventListener("click", this.handleOutsideClick);

    window.setTimeout(() => pathInput.focus(), 50);
  }

  onClose() {
    if (this.handleOutsideClick) {
      activeDocument.removeEventListener("click", this.handleOutsideClick);
      this.handleOutsideClick = undefined;
    }
    this.contentEl.empty();
  }
}

export class EditPathModal extends Modal {
  plugin: StoneGatePlugin;
  pathObj: ProtectedPath;
  onSubmit: (success: boolean) => void;

  constructor(app: App, plugin: StoneGatePlugin, pathObj: ProtectedPath, onSubmit: (success: boolean) => void) {
    super(app);
    this.plugin = plugin;
    this.pathObj = pathObj;
    this.onSubmit = onSubmit;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("modals.path.editTitle") });

    const isRoot = isRootPath(this.pathObj.path);
    const abstractFile = isRoot ? null : this.app.vault.getAbstractFileByPath(this.pathObj.path);
    const iconName = isRoot ? "home" : abstractFile instanceof TFolder ? "folder" : abstractFile instanceof TFile ? "file" : "help-circle";

    const pathLine = contentEl.createEl("p");
    pathLine.createSpan({ text: t("modals.path.pathPrefix") });
    const iconSpan = pathLine.createSpan({ cls: "sg-path-type-icon" });
    setIcon(iconSpan, iconName);
    pathLine.createSpan({ text: isRoot ? t("modals.path.vaultRootOption") : this.pathObj.path });

    // Label Input
    const labelWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    labelWrapper.createEl("label", { text: t("modals.path.friendlyLabel") });
    const labelInput = labelWrapper.createEl("input", { type: "text", attr: { placeholder: t("modals.path.labelPlaceholder") } });
    labelInput.value = this.pathObj.label || "";

    // Timeout Input
    const timeoutWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    timeoutWrapper.createEl("label", { text: t("modals.path.timeoutLabel") });
    const timeoutInput = timeoutWrapper.createEl("input", { type: "number", attr: { placeholder: t("modals.path.timeoutPlaceholderEdit"), step: "any", min: "0" } });
    timeoutInput.value = String(this.pathObj.timeoutMinutes);

    // Ghost mode toggle
    const ghostWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
    const ghostToggle = ghostWrapper.createEl("input", { type: "checkbox" });
    ghostToggle.checked = !isRoot && !!this.pathObj.enableGhostMode;
    ghostToggle.disabled = isRoot;
    const ghostLabel = ghostWrapper.createEl("span", {
      text: isRoot
        ? t("modals.path.enableGhostModeRootDisabled")
        : t("modals.path.enableGhostMode")
    });
    ghostLabel.addEventListener("click", () => {
      if (!ghostToggle.disabled) {
        ghostToggle.click();
      }
    });

    // Show in Unlock Menu toggle
    const menuWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
    const menuToggle = menuWrapper.createEl("input", { type: "checkbox" });
    menuToggle.checked = !!this.pathObj.showInUnlockMenu;
    const menuLabel = menuWrapper.createEl("span", { text: t("modals.path.showInUnlockMenu") });
    menuLabel.addEventListener("click", () => {
      if (!menuToggle.disabled) {
        menuToggle.click();
      }
    });

    // Description text for the new toggle
    contentEl.createEl("p", {
      text: t("modals.path.showInUnlockMenuDesc"),
      cls: "sg-modal-desc-small"
    });

    // Enforce initial disabled state if Ghost Mode was already enabled
    if (ghostToggle.checked) {
      menuToggle.checked = true;
      menuToggle.disabled = true;
    }

    // Enforce dependency logic
    ghostToggle.addEventListener("change", () => {
      if (ghostToggle.checked) {
        menuToggle.checked = true;
        menuToggle.disabled = true;
      } else {
        menuToggle.disabled = false;
      }
    });

    const pwdControls = contentEl.createDiv("sg-modal-button-row-left");
    const hasPathPassword = Boolean(this.pathObj.passwordHash || this.pathObj.passwordSalt);

    const pwdBtn = pwdControls.createEl("button", {
      text: hasPathPassword
        ? t("modals.path.changePathPasswordButton")
        : t("modals.path.setPathPasswordButton")
    });
    pwdBtn.addEventListener("click", () => {
      new PasswordModal(this.app, this.plugin, this.pathObj.passwordHash, this.pathObj.passwordSalt, t("targets.pathPassword"), (success, hash, salt) => {
        void (async () => {
          if (success && hash && salt) {
            this.pathObj.passwordHash = hash;
            this.pathObj.passwordSalt = salt;
            await this.plugin.saveSettings();
            this.onSubmit(true);
            this.close();
          }
        })();
      }).open();
    });

    if (hasPathPassword) {
      const pathPwdCorrupted = hasCorruptedCredential(this.pathObj.passwordHash, this.pathObj.passwordSalt);
      const rmPwdBtn = pwdControls.createEl("button", { text: t("modals.path.removePathPasswordButton"), cls: "mod-warning" });
      rmPwdBtn.addEventListener("click", () => {
        // If path password is corrupted, allow removing it after confirming Master Password.
        const confirmHash = pathPwdCorrupted ? undefined : this.pathObj.passwordHash;
        const confirmSalt = pathPwdCorrupted ? undefined : this.pathObj.passwordSalt;
        const confirmLabel = pathPwdCorrupted ? t("targets.masterPassword") : t("targets.pathPassword");
        new ConfirmPasswordModal(this.app, this.plugin, confirmHash, confirmSalt, confirmLabel, (success) => {
          void (async () => {
            if (success) {
              this.pathObj.passwordHash = undefined;
              this.pathObj.passwordSalt = undefined;
              await this.plugin.saveSettings();
              this.onSubmit(true);
              this.close();
            }
          })();
        }).open();
      });
    }

    // Hint Section (placed below password button)
    const hintWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
    hintWrapper.createEl("label", { text: t("modals.path.passwordHint") });
    const hintInput = hintWrapper.createEl("input", { type: "text", attr: { placeholder: t("common.hintPlaceholder") } });
    hintInput.value = this.pathObj.passwordHint || "";

    const toggleWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
    const showHintToggle = toggleWrapper.createEl("input", { type: "checkbox" });
    showHintToggle.checked = this.pathObj.showHint;
    const showHintLabel = toggleWrapper.createEl("span", { text: t("modals.path.showHintOnLockScreen") });
    showHintLabel.addEventListener("click", () => showHintToggle.click());

    const errorEl = contentEl.createDiv("sg-error");

    const controls = contentEl.createDiv("sg-modal-button-row-right");

    const submitBtn = controls.createEl("button", { text: t("common.save"), cls: "mod-cta" });
    const cancelBtn = controls.createEl("button", { text: t("common.cancel") });

    const submit = async () => {
      errorEl.textContent = "";
      const labelVal = labelInput.value.trim();
      const timeoutVal = parseFloat(timeoutInput.value);

      if (isNaN(timeoutVal) || timeoutVal < 0) {
        errorEl.textContent = t("modals.path.invalidTimeoutError");
        return;
      }

      this.pathObj.label = labelVal || undefined;
      this.pathObj.timeoutMinutes = timeoutVal;
      this.pathObj.passwordHint = hintInput.value.trim() || undefined;
      this.pathObj.showHint = showHintToggle.checked;
      this.pathObj.enableGhostMode = isRoot ? false : ghostToggle.checked;
      this.pathObj.showInUnlockMenu = this.pathObj.enableGhostMode ? true : menuToggle.checked;
      
      await this.plugin.saveSettings();
      this.plugin.lockManager.updateGhostModeStyles();
      this.onSubmit(true);
      this.close();
    };

    submitBtn.addEventListener("click", () => { void submit(); });
    cancelBtn.addEventListener("click", () => this.close());
    
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      }
    };
    labelInput.addEventListener("keydown", handleKey);
    timeoutInput.addEventListener("keydown", handleKey);
    hintInput.addEventListener("keydown", handleKey);

    window.setTimeout(() => labelInput.focus(), 50);
  }

  onClose() {
    this.contentEl.empty();
  }
}
