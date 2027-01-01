import type { TranslationKey } from "../index";

export const ar: Record<TranslationKey, string> = {
  // Common labels & buttons
  "common.vault": "الخزنة",
  "common.save": "حفظ",
  "common.cancel": "إلغاء",
  "common.confirm": "تأكيد",
  "common.add": "إضافة",
  "common.edit": "تعديل",
  "common.remove": "حذف",
  "common.setPassword": "تعيين كلمة مرور",
  "common.changePassword": "تغيير كلمة المرور",
  "common.hintPlaceholder": "تلميح أو رسالة مخصصة...",

  // Target names used in password modal titles
  "targets.masterPassword": "كلمة المرور الرئيسية",
  "targets.pathPassword": "كلمة مرور المسار",
  "targets.unlockMenu": "قائمة الفتح",
  "targets.unlockMenuPassword": "كلمة مرور قائمة الفتح",

  // Command palette commands
  "commands.lockVault": "قفل الخزنة الآن",
  "commands.lockCurrentFolder": "قفل المجلد الحالي",
  "commands.unlockPath": "فتح مسار مخفي أو مقفول",

  // Notices
  "notices.intruderAlert": "🚨 تنبيه أمني: تم رصد {{count}} محاولة فتح فاشلة.",
  "notices.unlockedWithRecoveryCode": "🔓 تم الفتح باستخدام رمز الاسترداد (المفتاح الشامل).",
  "notices.noRecoveryCodeConfigured": "لم يتم إعداد رمز استرداد. يمكنك إنشاؤه من إعدادات StoneGate.",
  "notices.lockoutBypassedWithRecoveryCode": "🔓 تم تجاوز الحظر المؤقت باستخدام رمز الاسترداد.",
  "notices.unlockMenuPasswordCorrupted": "بيانات كلمة مرور قائمة الفتح تالفة. يرجى إعادة تعيينها من إعدادات StoneGate.",
  "notices.masterPasswordCorrupted": "بيانات كلمة المرور الرئيسية تالفة. يرجى إصلاحها أو إعادة تعيينها في data.json.",
  "notices.recoveryCodeRemoved": "تم حذف رمز الاسترداد بنجاح.",
  "notices.recoveryCodeCopied": "تم نسخ رمز الاسترداد إلى الحافظة!",
  "notices.recoveryCodeCopyFailed": "تعذر النسخ تلقائيًا. يرجى تحديد الرمز ونسخه يدويًا.",
  "notices.invalidRecoveryCode": "❌ رمز الاسترداد غير صحيح.",
  "notices.pathUnlocked": "تم فتح \"{{name}}\".",

  // Lock screen overlay
  "overlay.passwordPlaceholder": "أدخل كلمة المرور",
  "overlay.unlockButton": "فتح",
  "overlay.useRecoveryCode": "استخدام رمز الاسترداد",
  "overlay.corruptedPasswordError": "بيانات كلمة المرور المحفوظة تالفة. استخدم رمز الاسترداد أو أصلح ملف data.json.",
  "overlay.incorrectPassword": "كلمة المرور غير صحيحة",
  "overlay.lockedOutForSeconds": "تم القفل المؤقت لمدة {{seconds}} ثانية",
  "overlay.attemptsCounter": "{{attempts}} / {{max}} محاولات",

  // Password validation
  "validation.passwordTooShort": "يجب أن تتكون كلمة المرور من 4 أحرف على الأقل.",
  "validation.passwordTooLong": "يجب ألا تتجاوز كلمة المرور {{max}} حرفًا.",
  "validation.passwordInvalidChars": "لا يمكن أن تحتوي كلمة المرور على أحرف تحكم غير صالحة.",

  // Settings headings
  "settings.headings.core": "الأساسيات",
  "settings.headings.masterPassword": "كلمة المرور الرئيسية",
  "settings.headings.protectedPaths": "المسارات المحمية",
  "settings.headings.behavior": "السلوك",
  "settings.headings.ghostModeAndCommands": "وضع الشبح والأوامر",
  "settings.headings.security": "الأمان",
  "settings.headings.appearance": "المظهر",

  // Settings: Core
  "settings.core.enableName": "تفعيل StoneGate",
  "settings.core.enableDesc": "تشغيل الحماية بشاشة القفل",

  // Settings: Master Password
  "settings.masterPassword.passwordName": "كلمة المرور",
  "settings.masterPassword.passwordDesc": "تُستخدم لفتح الخزنة والمجلدات المحمية",
  "settings.masterPassword.passwordCorruptedDesc": "تحذير: بيانات كلمة المرور الرئيسية المحفوظة غير مكتملة. استخدم رمز الاسترداد أو أصلح ملف data.json.",
  "settings.masterPassword.hintName": "تلميح كلمة المرور الرئيسية",
  "settings.masterPassword.hintDesc": "تلميح اختياري يظهر على شاشة القفل للمسارات التي تستخدم كلمة المرور الرئيسية",
  "settings.masterPassword.showHintName": "إظهار تلميح كلمة المرور الرئيسية",
  "settings.masterPassword.showHintDesc": "عرض تلميح كلمة المرور الرئيسية على شاشة القفل",

  // Settings: Protected Paths
  "settings.protectedPaths.addName": "إضافة مسار محمي",
  "settings.protectedPaths.addDesc": "اختر مجلدًا أو ملفًا أو الخزنة بالكامل لحمايتها.",
  "settings.protectedPaths.addButton": "إضافة مسار",
  "settings.protectedPaths.neverAutoLock": "بدون قفل تلقائي عند الخمول",
  "settings.protectedPaths.timeoutMinutes": "قفل بعد {{minutes}} دقيقة",
  "settings.protectedPaths.hasOwnPasswordBadge": "🔑 كلمة مرور خاصة",
  "settings.protectedPaths.ghostModeBadge": "👻 وضع الشبح",

  // Settings: Behavior
  "settings.behavior.lockOnStartupName": "القفل عند بدء التشغيل",
  "settings.behavior.lockOnStartupDesc": "طلب كلمة المرور فور فتح Obsidian",
  "settings.behavior.lockOnBlurName": "القفل عند مغادرة نافذة Obsidian",
  "settings.behavior.lockOnBlurDesc": "القفل تلقائيًا عندما تفقد النافذة التركيز.",
  "settings.behavior.lockOnBlurNote": "ملاحظة: فتح أي تطبيق آخر (بما في ذلك أدوات لقطات الشاشة) يُعد فقدانًا للتركيز؛ لذا عند تفعيل هذا الخيار — خصوصًا مع فترة سماح 0 — قد يؤدي التقاط الشاشة إلى قفل الخزنة فورًا.",
  "settings.behavior.blurGracePeriodName": "فترة السماح قبل القفل (بالثواني)",
  "settings.behavior.blurGracePeriodDesc": "المدة بالثواني قبل القفل بعد فقدان التركيز (0 = فوري)",
  "settings.behavior.maxFailedAttemptsName": "الحد الأقصى للمحاولات الفاشلة",
  "settings.behavior.maxFailedAttemptsDesc": "0 = غير محدود",
  "settings.behavior.lockoutDurationName": "مدة الحظر المؤقت (بالثواني)",
  "settings.behavior.intruderAlertName": "تنبيه المتطفلين",
  "settings.behavior.intruderAlertDesc": "إظهار إشعار عند الفتح في حال وجود محاولات فاشلة سابقة",

  // Settings: Ghost Mode & Commands
  "settings.ghostMode.keepHiddenName": "إبقاء مسارات وضع الشبح مخفية عند الفتح العادي",
  "settings.ghostMode.keepHiddenDesc": "عند التفعيل، فتح الخزنة أو أي مسار عادي بكلمة المرور الرئيسية لن يُظهر مسارات وضع الشبح تلقائيًا؛ ستبقى مخفية حتى يتم فتحها صراحةً.",
  "settings.ghostMode.unlockMenuPasswordName": "كلمة مرور الوصول لقائمة الفتح",
  "settings.ghostMode.unlockMenuPasswordDesc": "تُستخدم للوصول إلى قائمة المسارات المخفية والمقفولة في لوحة الأوامر",
  "settings.ghostMode.unlockMenuPasswordCorruptedDesc": "تحذير: بيانات كلمة مرور قائمة الفتح تالفة. يرجى حذفها أو إعادة تعيينها.",
  "settings.ghostMode.directUnlockName": "تخطي كلمة المرور الثانية من قائمة الفتح",
  "settings.ghostMode.directUnlockDesc": "عند تعيين كلمة مرور لقائمة الفتح، يؤدي اختيار مسار بدون كلمة مرور خاصة إلى فتحه فورًا دون طلب كلمة المرور الرئيسية مجددًا.",
  "settings.ghostMode.directUnlockNote": "ملاحظة أمنية: أي شخص يعرف كلمة مرور قائمة الفتح سيتمكن من فتح هذه المسارات، لذا استخدم كلمة مرور قوية. المسارات ذات كلمة المرور الخاصة ستستمر في طلبها.",
  "settings.ghostMode.directUnlockInactive": "(غير نشط حتى يتم تعيين كلمة مرور لقائمة الفتح.)",
  "settings.ghostMode.unlockMenuHintName": "تلميح كلمة مرور قائمة الفتح",
  "settings.ghostMode.unlockMenuHintDesc": "تلميح يظهر عند طلب كلمة مرور قائمة الفتح",

  // Settings: Security
  "settings.security.recoveryCodeName": "رمز الاسترداد (المفتاح الشامل)",
  "settings.security.recoveryCodeDesc": "رمز استرداد من 6 أحرف يمكنه تجاوز القفل وفتح أي مسار إذا نسيت كلمة المرور.",
  "settings.security.recoveryCodeConfiguredDesc": "تم إعداد رمز الاسترداد بنجاح. يمكنك استخدامه لتجاوز شاشات القفل. (لأسباب أمنية، يتم حفظ التجزئة فقط ولا يمكن عرض الرمز مرة أخرى).",
  "settings.security.removeRecoveryCodeButton": "حذف رمز الاسترداد",
  "settings.security.generateRecoveryCodeButton": "إنشاء رمز استرداد",

  // Settings: Appearance
  "settings.appearance.languageName": "اللغة",
  "settings.appearance.languageDesc": "اختر لغة العرض لإضافة StoneGate (التلقائي يتبع لغة Obsidian الحالية)",
  "settings.appearance.languageAuto": "تلقائي (حسب لغة Obsidian)",
  "settings.appearance.showTitleName": "إظهار عنوان StoneGate",
  "settings.appearance.showTitleDesc": "عرض اسم الإضافة 'StoneGate' أعلى شاشة القفل",
  "settings.appearance.customTitleName": "عنوان شاشة القفل المخصص",
  "settings.appearance.customTitleDesc": "نص مخصص يظهر أعلى شاشة القفل (الافتراضي: 'StoneGate')",
  "settings.appearance.showFullTitleBarName": "إظهار شريط العنوان الكامل للنافذة",
  "settings.appearance.showFullTitleBarDesc": "عرض شريط عنوان النافذة بالكامل أعلى شاشة القفل (متناسق مع الثيم الحالي) بدلًا من أزرار التحكم فقط. لنسخة سطح المكتب فقط.",
  "settings.appearance.customBackgroundName": "رابط أو مسار خلفية مخصصة",
  "settings.appearance.customBackgroundDesc": "رابط خارجي (http/https) أو مسار صورة داخل الخزنة لاستخدامها كخلفية لشاشة القفل.",
  "settings.appearance.backgroundBlurName": "درجة تمويه الخلفية",
  "settings.appearance.backgroundBlurDesc": "مدى تمويه صورة الخلفية المخصصة على شاشة القفل (من 2px إلى 10px).",

  // Modals: Password & Confirm Password
  "modals.password.changeTitle": "تغيير {{target}}",
  "modals.password.setTitle": "تعيين {{target}}",
  "modals.password.currentPasswordPlaceholder": "كلمة المرور الحالية",
  "modals.password.newPasswordPlaceholder": "كلمة المرور الجديدة",
  "modals.password.confirmPasswordPlaceholder": "تأكيد كلمة المرور",
  "modals.password.corruptedError": "بيانات كلمة المرور المحفوظة تالفة ولا يمكن التحقق منها.",
  "modals.password.mismatchError": "كلمتا المرور غير متطابقتين.",
  "modals.password.currentIncorrectError": "كلمة المرور الحالية غير صحيحة.",
  "modals.confirmPassword.title": "تأكيد {{target}}",
  "modals.confirmPassword.description": "يرجى إدخال كلمة المرور للمتابعة.",
  "modals.confirmPassword.passwordPlaceholder": "كلمة المرور",
  "modals.confirmPassword.incorrectError": "كلمة المرور غير صحيحة.",

  // Modals: Add / Edit Protected Path
  "modals.path.addTitle": "إضافة مسار محمي",
  "modals.path.editTitle": "تعديل مسار محمي",
  "modals.path.pathLabel": "مسار المجلد أو الملف (مثال: Secret أو Notes/todo.md أو / للخزنة كاملة)",
  "modals.path.pathPlaceholder": "المسار...",
  "modals.path.pathPrefix": "المسار: ",
  "modals.path.vaultRootOption": "الخزنة (/)",
  "modals.path.friendlyLabelOptional": "اسم تعريفي (اختياري)",
  "modals.path.friendlyLabel": "الاسم التعريفي",
  "modals.path.friendlyLabelPlaceholder": "أسراري",
  "modals.path.labelPlaceholder": "الاسم",
  "modals.path.timeoutLabel": "مهلة القفل بالدقائق (0 = بدون قفل تلقائي؛ يُسمح بالكسور مثل 0.5 = 30 ثانية)",
  "modals.path.timeoutPlaceholderAdd": "بالدقائق (0 = أبدًا، 0.5 = 30 ثانية، 3 = 3 دقائق)",
  "modals.path.timeoutPlaceholderEdit": "بالدقائق (0 = أبدًا)",
  "modals.path.enableGhostMode": "تفعيل وضع الشبح (إخفاء هذا المسار من مستكشف الملفات)",
  "modals.path.enableGhostModeRootDisabled": "تفعيل وضع الشبح (غير متاح لجذر الخزنة)",
  "modals.path.showInUnlockMenu": "إظهار في قائمة الفتح",
  "modals.path.showInUnlockMenuDesc": "عند التفعيل، سيظهر هذا المسار في قائمة الفتح. ملاحظة: مسارات وضع الشبح تظهر دائمًا.",
  "modals.path.setPasswordOptionalButton": "تعيين كلمة مرور لهذا المسار (اختياري)",
  "modals.path.passwordSetButton": "تم تعيين كلمة مرور المسار ✓",
  "modals.path.changePathPasswordButton": "تغيير كلمة مرور المسار",
  "modals.path.setPathPasswordButton": "تعيين كلمة مرور المسار",
  "modals.path.removePathPasswordButton": "حذف كلمة مرور المسار",
  "modals.path.passwordHintOptional": "تلميح كلمة المرور (اختياري)",
  "modals.path.passwordHint": "تلميح كلمة المرور",
  "modals.path.showHintOnLockScreen": "إظهار التلميح على شاشة القفل",
  "modals.path.emptyPathError": "لا يمكن أن يكون المسار فارغًا.",
  "modals.path.invalidTimeoutError": "يجب أن تكون المهلة 0 أو رقمًا موجبًا.",
  "modals.path.duplicatePathError": "هذا المسار محمي بالفعل.",

  // Modals: Recovery Code Display & Bypass
  "modals.recoveryDisplay.title": "🔑 تم إنشاء رمز استرداد آمن",
  "modals.recoveryDisplay.description": "يعمل رمز الاسترداد هذا كمفتاح شامل يمكنه تجاوز القفل وفتح أي مجلد محمي أو الخزنة كاملة إذا نسيت كلمة المرور.",
  "modals.recoveryDisplay.warningTitle": "⚠️ تحذير مهم:",
  "modals.recoveryDisplay.warningText": "دوّن هذا الرمز أو احفظه في مدير كلمات مرور آمن. لأسباب أمنية، يتم تشفير الرمز بتجزئة أحادية قبل الحفظ ولا يمكن عرضه أو استعادته مرة أخرى بعد إغلاق هذه النافذة.",
  "modals.recoveryDisplay.copyButton": "نسخ الرمز",
  "modals.recoveryDisplay.copiedButton": "تم النسخ!",
  "modals.recoveryDisplay.doneButton": "تم / حفظته",
  "modals.recoveryBypass.title": "🔑 تجاوز القفل برمز الاسترداد",
  "modals.recoveryBypass.description": "الحساب مقفول مؤقتًا حاليًا. أدخل رمز الاسترداد المكوّن من 6 أحرف لتجاوز القفل المؤقت والفتح فورًا.",
  "modals.recoveryBypass.submitButton": "استخدام رمز الاسترداد",
  "modals.recoveryBypass.verifyingButton": "جارٍ التحقق…",
  "modals.recoveryBypass.missingOrCorruptedError": "بيانات رمز الاسترداد غير موجودة أو تالفة.",
  "modals.recoveryBypass.emptyCodeError": "يرجى إدخال رمز الاسترداد.",
  "modals.recoveryBypass.corruptedVerifyError": "بيانات رمز الاسترداد تالفة ولا يمكن التحقق منها.",
  "modals.recoveryBypass.invalidCodeError": "رمز الاسترداد غير صحيح. يرجى التأكد والمحاولة مجددًا.",

  // Modals: Unlock Path Menu
  "modals.unlockPath.placeholder": "ابحث عن مسار مقفول لفتحه...",
};
