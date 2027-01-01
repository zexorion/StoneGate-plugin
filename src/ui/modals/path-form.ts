import { t } from "../../i18n";

export interface PathEntry {
  path: string;
  lowerPath: string;
  type: "vault" | "folder" | "file";
}

export interface PathFormValues {
  label: string;
  timeoutValue: string;
  enableGhostMode: boolean;
  showInUnlockMenu: boolean;
  passwordHint: string;
  showHint: boolean;
}

export interface PathFormOptions {
  isRoot: boolean;
  mode: "add" | "edit";
  initial?: Partial<PathFormValues>;
  renderBeforeHint?: (container: HTMLElement) => void;
}

export interface PathFormControls {
  labelInput: HTMLInputElement;
  timeoutInput: HTMLInputElement;
  ghostToggle: HTMLInputElement;
  menuToggle: HTMLInputElement;
  hintInput: HTMLInputElement;
  showHintToggle: HTMLInputElement;
  errorEl: HTMLElement;
  syncRootState: (isRoot: boolean) => void;
  bindEnterSubmit: (onEnter: () => void) => void;
}

/**
 * Ranks vault path candidates so exact/prefix matches appear before substring matches,
 * avoiding repeated `.toLowerCase()` allocations during autocomplete typing.
 */
export function rankVaultPathMatches(
  entries: readonly PathEntry[],
  rawQuery: string,
  limit: number = 8
): PathEntry[] {
  const lowerRaw = rawQuery.toLowerCase().trim();
  if (!lowerRaw) return [];
  const stripped = lowerRaw.replace(/^\/+/, "");
  const vaultTokens = `${t("common.vault").toLowerCase()} vault /`;

  const prefixMatches: PathEntry[] = [];
  const substringMatches: PathEntry[] = [];

  for (const entry of entries) {
    const searchable = entry.type === "vault" ? vaultTokens : entry.lowerPath;
    const isPrefix =
      (stripped.length > 0 && searchable.startsWith(stripped)) ||
      searchable.startsWith(lowerRaw);

    if (isPrefix) {
      prefixMatches.push(entry);
      if (prefixMatches.length >= limit) break;
      continue;
    }

    if (substringMatches.length < limit) {
      const isSubstring =
        (stripped.length > 0 && searchable.includes(stripped)) ||
        searchable.includes(lowerRaw);
      if (isSubstring) {
        substringMatches.push(entry);
      }
    }
  }

  if (prefixMatches.length >= limit) {
    return prefixMatches.slice(0, limit);
  }
  return prefixMatches.concat(substringMatches.slice(0, limit - prefixMatches.length));
}

/**
 * Shared form builder for AddPathModal and EditPathModal preserving exact field ordering,
 * i18n copy, Ghost Mode <-> Unlock Menu dependency rules, and Enter-key submission.
 */
export function createPathFormFields(
  contentEl: HTMLElement,
  options: PathFormOptions
): PathFormControls {
  const { isRoot, mode, initial, renderBeforeHint } = options;

  // Label Input
  const labelWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
  labelWrapper.createEl("label", {
    text: mode === "add" ? t("modals.path.friendlyLabelOptional") : t("modals.path.friendlyLabel"),
  });
  const labelInput = labelWrapper.createEl("input", {
    type: "text",
    attr: {
      placeholder:
        mode === "add" ? t("modals.path.friendlyLabelPlaceholder") : t("modals.path.labelPlaceholder"),
    },
  });
  labelInput.value = initial?.label ?? "";

  // Timeout Input
  const timeoutWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
  timeoutWrapper.createEl("label", { text: t("modals.path.timeoutLabel") });
  const timeoutInput = timeoutWrapper.createEl("input", {
    type: "number",
    attr: {
      placeholder:
        mode === "add"
          ? t("modals.path.timeoutPlaceholderAdd")
          : t("modals.path.timeoutPlaceholderEdit"),
      step: "any",
      min: "0",
    },
  });
  timeoutInput.value = initial?.timeoutValue ?? "3";

  // Ghost Mode toggle
  const ghostWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
  const ghostToggle = ghostWrapper.createEl("input", { type: "checkbox" });
  ghostToggle.checked = !isRoot && Boolean(initial?.enableGhostMode);
  ghostToggle.disabled = isRoot;
  const ghostLabel = ghostWrapper.createEl("span", {
    text:
      mode === "edit" && isRoot
        ? t("modals.path.enableGhostModeRootDisabled")
        : t("modals.path.enableGhostMode"),
  });
  ghostLabel.addEventListener("click", () => {
    if (!ghostToggle.disabled) {
      ghostToggle.click();
    }
  });

  // Show in Unlock Menu toggle
  const menuWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
  const menuToggle = menuWrapper.createEl("input", { type: "checkbox" });
  menuToggle.checked = Boolean(initial?.showInUnlockMenu);
  const menuLabel = menuWrapper.createEl("span", { text: t("modals.path.showInUnlockMenu") });
  menuLabel.addEventListener("click", () => {
    if (!menuToggle.disabled) {
      menuToggle.click();
    }
  });

  contentEl.createEl("p", {
    text: t("modals.path.showInUnlockMenuDesc"),
    cls: "sg-modal-desc-small",
  });

  const syncMenuDependency = () => {
    if (ghostToggle.checked) {
      menuToggle.checked = true;
      menuToggle.disabled = true;
    } else {
      menuToggle.disabled = false;
    }
  };
  syncMenuDependency();
  ghostToggle.addEventListener("change", syncMenuDependency);

  if (renderBeforeHint) {
    renderBeforeHint(contentEl);
  }

  // Hint Section (placed below password button(s))
  const hintWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-small-margin" });
  hintWrapper.createEl("label", {
    text: mode === "add" ? t("modals.path.passwordHintOptional") : t("modals.path.passwordHint"),
  });
  const hintInput = hintWrapper.createEl("input", {
    type: "text",
    attr: { placeholder: t("common.hintPlaceholder") },
  });
  hintInput.value = initial?.passwordHint ?? "";

  const toggleWrapper = contentEl.createDiv({ cls: "sg-modal-input-container sg-flex-row" });
  const showHintToggle = toggleWrapper.createEl("input", { type: "checkbox" });
  showHintToggle.checked = Boolean(initial?.showHint);
  const showHintLabel = toggleWrapper.createEl("span", { text: t("modals.path.showHintOnLockScreen") });
  showHintLabel.addEventListener("click", () => showHintToggle.click());

  const errorEl = contentEl.createDiv("sg-error");

  return {
    labelInput,
    timeoutInput,
    ghostToggle,
    menuToggle,
    hintInput,
    showHintToggle,
    errorEl,
    syncRootState(rootSelected: boolean) {
      if (rootSelected) {
        ghostToggle.checked = false;
        ghostToggle.disabled = true;
        menuToggle.disabled = false;
      } else {
        ghostToggle.disabled = false;
      }
    },
    bindEnterSubmit(onEnter: () => void) {
      const handleKey = (e: KeyboardEvent) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onEnter();
        }
      };
      labelInput.addEventListener("keydown", handleKey);
      timeoutInput.addEventListener("keydown", handleKey);
      hintInput.addEventListener("keydown", handleKey);
    },
  };
}
