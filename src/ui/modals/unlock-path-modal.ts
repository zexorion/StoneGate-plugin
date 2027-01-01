import { App, FuzzySuggestModal, Notice } from "obsidian";
import { ProtectedPath } from "../../types";
import type StoneGatePlugin from "../../main";
import { t } from "../../i18n";

export class UnlockPathModal extends FuzzySuggestModal<ProtectedPath> {
  plugin: StoneGatePlugin;
  private authenticatedViaMenuPassword: boolean;

  constructor(app: App, plugin: StoneGatePlugin, authenticatedViaMenuPassword = false) {
    super(app);
    this.plugin = plugin;
    this.authenticatedViaMenuPassword = authenticatedViaMenuPassword;
    this.setPlaceholder(t("modals.unlockPath.placeholder"));
  }

  getItems(): ProtectedPath[] {
    // Return only paths that are currently locked and either Ghosted or marked for the menu
    return this.plugin.settings.protectedPaths.filter(p => 
      this.plugin.lockManager.isLocked(p.path) && 
      (p.enableGhostMode === true || p.showInUnlockMenu === true)
    );
  }

  getItemText(item: ProtectedPath): string {
    return item.label ? `${item.label} (${item.path})` : item.path;
  }

  onChooseItem(item: ProtectedPath, _evt: MouseEvent | KeyboardEvent): void {
    const hasCustomCredential = Boolean(item.passwordHash || item.passwordSalt);

    if (
      this.authenticatedViaMenuPassword &&
      this.plugin.settings.unlockMenuDirectUnlock &&
      !hasCustomCredential
    ) {
      this.plugin.lockManager.unlockPathDirect(item.id);
      new Notice(t("notices.pathUnlocked", { name: item.label || item.path }), 3000);
      return;
    }

    // Trigger the overlay to unlock that specific path
    this.plugin.lockManager.triggerLock(item.path);
  }
}
