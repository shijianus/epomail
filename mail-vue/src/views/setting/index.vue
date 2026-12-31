<template>
  <div class="box">
    <!-- Section 1: Account Security Information -->
    <div class="container">
      <div class="title">{{ $t('securitySetting') }}</div>
      <div class="item" id="username">
        <div>{{ $t('username') }}</div>
        <div>
          <span v-if="setNameShow" class="edit-name-input">
            <el-input v-model="accountName"></el-input>
            <span class="edit-name" @click="setName">
             {{ $t('save') }}
            </span>
          </span>
          <span v-else class="user-name">
            <span>{{ userStore.user.name }}</span>
            <span class="edit-name" @click="showSetName">
             {{ $t('change') }}
            </span>
          </span>
        </div>
      </div>
      <div class="item" id="emailAccount">
        <div>{{ $t('emailAccount') }}</div>
        <div>{{ userStore.user.email }}</div>
      </div>
      <div class="item" id="password">
        <div>{{ $t('password') }}</div>
        <div style="display: flex; align-items: center; gap: 16px;">
          <el-button v-if="initialPwd.canSet" type="primary" @click="initialPwdShow = true">{{ $t('setInitialPwdBtn') }}</el-button>
          <el-button v-else type="primary" @click="pwdShow = true">{{ $t('changePwdBtn') }}</el-button>
          <span v-if="passwordChangedText" style="font-size: 12px; color: var(--text-muted);">{{ passwordChangedText }}</span>
        </div>
      </div>
      <div v-if="initialPwd.canSet" class="initial-pwd-hint">
        {{ $t('setInitialPwdHint', { minutes: initialPwd.windowMinutes }) }}
      </div>
    </div>

    <TransportSecurity v-if="userStore.user.transportInfoEnabled === true" :key="userStore.user.userId" />

    <!-- Section 2: Google-Style 2-Step Verification Center -->
    <div class="container two-factor-center" id="totp" v-if="totpStatus.globalEnabled">
      <div class="title">{{ $t('twoFactorCenter') }}</div>

      <!-- Hero Status Banner -->
      <div class="two-factor-banner" :class="{ 'is-enabled': totpStatus.enabled }">
        <div class="banner-left">
          <div class="shield-badge" :class="{ 'active-shield': totpStatus.enabled }">
            <Icon v-if="totpStatus.enabled" icon="fluent:shield-checkmark-20-filled" width="28" height="28" />
            <Icon v-else icon="fluent:shield-20-regular" width="28" height="28" />
          </div>
          <div class="banner-texts">
            <div class="banner-status-row">
              <span class="banner-title">{{ $t('totpTitle') }}</span>
              <el-tag
                :type="totpStatus.enabled ? 'success' : 'info'"
                effect="dark"
                round
                class="status-pill"
              >
                {{ totpStatus.enabled ? ($t('totpEnabled')) : ($t('totpDisabled')) }}
              </el-tag>
            </div>
            <div class="banner-desc">
              <span v-if="totpStatus.enabled">
                {{ totpStatus.createdAt ? $t('twoFactorProtectedSince', { date: formatDate(totpStatus.createdAt) }) : $t('totpEnabledDesc') }}
              </span>
              <span v-else>
                {{ $t('twoFactorBannerDisabledDesc') }}
              </span>
            </div>
          </div>
        </div>
        <div class="banner-right">
          <el-button
            v-if="totpStatus.enabled"
            type="danger"
            plain
            :loading="totpLoading"
            @click="openDisableTotpModal"
            class="action-pill-btn"
          >
            <Icon icon="fluent:power-20-regular" width="16" height="16" style="margin-right: 6px;" />
            {{ $t('turnOff2FA') }}
          </el-button>
        </div>
      </div>

      <!-- Second-Step Verification Methods -->
      <div class="second-steps-card">
        <div class="card-header">
          <div class="sub-title" style="display: inline-flex; align-items: center; gap: 6px;">
            <span>{{ $t('secondStepMethods') }}</span>
            <el-tooltip effect="dark" :content="$t('secondStepMethodsDesc')" placement="top">
              <Icon icon="fluent:question-circle-16-regular" width="16" height="16" style="cursor: pointer; color: var(--el-text-color-secondary);" />
            </el-tooltip>
          </div>
        </div>

        <div class="methods-list">
          <!-- Method 1: Authenticator App (TOTP) -->
          <div class="method-item">
            <div class="method-icon-box app-icon-box">
              <Icon icon="fluent:phone-key-24-regular" width="22" height="22" />
            </div>
            <div class="method-content">
              <div class="method-headline">
                <span class="method-name">{{ $t('authenticatorApp') }}</span>
                <el-tag :type="totpStatus.totpConfigured ? 'success' : 'info'" size="small" effect="plain" round>
                  {{ totpStatus.totpConfigured ? ($t('configured')) : ($t('notConfigured')) }}
                </el-tag>
              </div>
              <div class="method-subtext">
                {{ $t('authenticatorAppDesc') }}
              </div>
            </div>
            <div class="method-action dual-actions">
              <template v-if="totpStatus.totpConfigured">
                <el-button
                  size="default"
                  plain
                  :loading="totpLoading"
                  @click="startTotpSetup"
                >
                  <Icon icon="fluent:arrow-sync-16-regular" width="14" height="14" style="margin-right: 4px;" />
                  {{ $t('updateTotpBtn') }}
                </el-button>
                <el-button
                  size="default"
                  type="danger"
                  plain
                  @click="openDisableTotpModal"
                >
                  <Icon icon="lucide:trash-2" width="14" height="14" style="margin-right: 4px;" />
                  {{ $t('deleteTotpBtn') }}
                </el-button>
              </template>
              <el-button
                v-else
                size="default"
                type="primary"
                :loading="totpLoading"
                @click="startTotpSetup"
              >
                {{ $t('turnOn2FA') }}
              </el-button>
            </div>
          </div>

          <!-- Method 2: Backup Recovery Codes -->
          <div class="method-item" id="backupCodes">
            <div class="method-icon-box backup-icon-box">
              <Icon icon="fluent:password-24-regular" width="22" height="22" />
            </div>
            <div class="method-content">
              <div class="method-headline">
                <span class="method-name">{{ $t('backupCodesTitle') }}</span>
                <el-tag v-if="totpStatus.enabled" type="warning" size="small" effect="plain" round>
                  {{ $t('backupCodesRemainingCount', { count: totpStatus.backupCodesRemaining }) }}
                </el-tag>
                <el-tag v-else type="info" size="small" effect="plain" round>
                  {{ $t('notConfigured') }}
                </el-tag>
              </div>
              <div class="method-subtext">
                {{ $t('backupCodesDesc') }}
              </div>
            </div>
            <div class="method-action dual-actions">
              <template v-if="totpStatus.enabled">
                <el-button
                  size="default"
                  @click="openViewBackupCodesModal"
                >
                  {{ $t('viewBackupCodesBtn') }}
                </el-button>
                <el-button
                  size="default"
                  @click="openRegenBackupModal"
                >
                  {{ $t('totpRegenBackupBtn') }}
                </el-button>
              </template>
              <el-button v-else size="default" disabled>
                {{ $t('viewBackupCodesBtn') }}
              </el-button>
            </div>
          </div>

          <!-- Method 3: Passkeys & Security Keys (WebAuthn / FIDO2) -->
          <div class="method-item passkey-section-item" id="passkeys">
            <div class="method-main-row">
              <div class="method-icon-box passkey-icon-box">
                <Icon icon="fluent:shield-keyhole-24-regular" width="22" height="22" />
              </div>
              <div class="method-content">
                <div class="method-headline">
                  <span class="method-name">{{ $t('passkeysAndSecurityKeys') }}</span>
                  <el-tag :type="passkeyList.length > 0 ? 'success' : 'info'" size="small" effect="plain" round>
                    {{ passkeyList.length > 0 ? $t('keysCount', { count: passkeyList.length }) : $t('notConfigured') }}
                  </el-tag>
                </div>
                <div class="method-subtext">
                  {{ $t('passkeysDesc') }}
                </div>
              </div>
              <div class="method-action">
                <el-button
                  type="primary"
                  size="default"
                  plain
                  @click="openAddPasskeyModal"
                >
                  <Icon icon="fluent:add-12-filled" width="14" height="14" style="margin-right: 4px;" />
                  {{ $t('addSecurityKeyBtn') }}
                </el-button>
              </div>
            </div>

            <!-- Registered Passkeys Sub-list -->
            <div v-if="passkeyList.length > 0" class="passkeys-sublist">
              <div
                v-for="key in passkeyList"
                :key="key.id"
                class="passkey-row"
              >
                <div class="passkey-info">
                  <Icon icon="fluent:laptop-shield-20-regular" width="20" height="20" class="key-icon" />
                  <div class="passkey-details">
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                      <span class="passkey-name" style="font-weight: 600;">{{ key.name }}</span>
                      <!-- Initial Device Badge -->
                      <el-tag v-if="key.isInitialDevice" size="small" type="success" effect="plain" round>
                        {{ $t('initialDeviceBadge') }}
                      </el-tag>
                      <!-- Status Badge -->
                      <el-tag v-if="key.status === 'active'" size="small" type="success" effect="light" round>
                        {{ $t('passkeyStatusActive') }}
                      </el-tag>
                      <el-tag v-else-if="key.status === 'pending_verification'" size="small" type="warning" effect="light" round>
                        {{ $t('passkeyStatusTimelocked', { days: key.timelockRemainingDays }) }}
                      </el-tag>
                    </div>
                    <div class="passkey-date" style="font-size: 12px; color: var(--el-text-color-secondary); margin-top: 3px;">
                      <span>{{ $t('tabRegisteredAt') }}: {{ formatDate(key.createdAt) }}</span>
                      <span v-if="key.verifiedAt && !key.isInitialDevice" style="margin-left: 12px;">{{ $t('passkeyApprovedAt') }}: {{ formatDate(key.verifiedAt) }}</span>
                    </div>
                  </div>
                </div>
                <div class="passkey-actions" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                  <!-- Test Button -->
                  <el-button
                    type="primary"
                    text
                    size="small"
                    :loading="testingKeyId === key.id"
                    @click="handleTestPasskey(key)"
                  >
                    <Icon icon="fluent:play-circle-16-regular" width="16" height="16" style="margin-right: 4px;" />
                    {{ $t('testPasskeyBtn') }}
                  </el-button>

                  <!-- Approve via TOTP button if pending -->
                  <el-button
                    v-if="key.status === 'pending_verification' && totpStatus.totpConfigured"
                    type="primary"
                    size="small"
                    plain
                    @click="openApprovePasskeyModal(key)"
                  >
                    <Icon icon="fluent:shield-checkmark-16-regular" width="14" height="14" style="margin-right: 4px;" />
                    {{ $t('approvePasskeyBtn') }}
                  </el-button>

                  <!-- Manually activate if 30 days timelock expired -->
                  <el-button
                    v-if="key.status === 'pending_verification' && key.canActivateNow"
                    type="success"
                    size="small"
                    plain
                    :loading="activatingKeyId === key.id"
                    @click="handleActivateTimelock(key)"
                  >
                    <Icon icon="fluent:checkmark-circle-16-regular" width="14" height="14" style="margin-right: 4px;" />
                    {{ $t('activatePasskeyNowBtn') }}
                  </el-button>

                  <!-- Delete Button -->
                  <el-button
                    type="danger"
                    text
                    size="small"
                    @click="confirmDeletePasskey(key)"
                  >
                    <Icon icon="lucide:trash-2" width="16" height="16" />
                  </el-button>
                </div>
              </div>
            </div>
            <div v-else class="empty-passkeys-hint">
              <span>{{ $t('noSecurityKeys') }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Section 3: Linked third-party sign-in identities -->
    <div class="container linked-accounts" id="oauthIdentities">
      <div class="linked-accounts-head">
        <div>
          <div class="title">{{ $t('linkedAccountsTitle') }}</div>
          <div class="linked-accounts-desc">{{ $t('linkedAccountsDesc') }}</div>
        </div>
      </div>

      <div v-if="oauthIdentities.loading" class="identity-empty">
        <el-icon class="is-loading"><Loading /></el-icon>
      </div>

      <div v-else-if="oauthIdentityRows.length === 0" class="identity-empty">
        <span>{{ $t('linkedAccountsEmpty') }}</span>
      </div>

      <div v-else class="identity-list">
        <div v-for="row in oauthIdentityRows" :key="row.key" class="identity-row">
          <div class="identity-main">
            <div class="identity-icon">
              <Icon :icon="row.icon" width="22" height="22" />
            </div>
            <div class="identity-text">
              <div class="identity-name">
                <span>{{ row.name }}</span>
                <el-tag v-if="row.identity" type="success" size="small" effect="plain" round>
                  {{ $t('linkedAccountBound') }}
                </el-tag>
                <el-tag v-else type="info" size="small" effect="plain" round>
                  {{ $t('linkedAccountNotBound') }}
                </el-tag>
              </div>
              <div class="identity-sub">
                <template v-if="row.identity">
                  {{ row.identity.name || row.identity.username || row.name }}
                  <span v-if="row.identity.boundAt"> · {{ $t('linkedAccountBoundAt', { date: formatDate(row.identity.boundAt) }) }}</span>
                </template>
                <template v-else>{{ $t('linkedAccountUnboundHint') }}</template>
              </div>
            </div>
          </div>
          <div class="identity-action">
            <el-button
              v-if="!row.identity"
              type="primary"
              plain
              size="default"
              :disabled="row.enabled === false"
              @click="openOauthBind(row)"
            >
              {{ $t('linkedAccountBindBtn') }}
            </el-button>
            <el-button
              v-else
              type="danger"
              plain
              size="default"
              :disabled="oauthIdentities.identities.length <= 1 && !oauthIdentities.login.hasPassword"
              :title="oauthIdentities.identities.length <= 1 && !oauthIdentities.login.hasPassword ? $t('linkedAccountLastMethodHint') : ''"
              @click="openOauthUnbind(row)"
            >
              {{ $t('linkedAccountUnbindBtn') }}
            </el-button>
          </div>
        </div>
      </div>

      <div v-if="!oauthIdentities.login.canRemoveIdentity" class="identity-warning">
        <Icon icon="fluent:warning-16-regular" width="16" height="16" />
        <span>{{ $t('linkedAccountLastMethodHint') }}</span>
      </div>
    </div>

    <!-- Section 4: Account Deletion -->
    <div class="container del-email" id="deleteUser">
      <div class="title">{{ $t('deleteUser') }}</div>
      <div class="del-msg">
        {{ $t('privacySettings.accountDeletionHint') }}
      </div>
      <div class="del-action">
        <el-button type="danger" plain :loading="deletingAccount" @click="deleteConfirm">{{ $t('deleteUserBtn') }}</el-button>
      </div>
    </div>

    <!-- Change Password Dialog -->
    <el-dialog v-model="pwdShow" :title="$t('changePassword')" width="340px">
      <div class="update-pwd">
        <el-input type="password" :placeholder="$t('password')" v-model="form.oldPassword" autocomplete="current-password"/>
        <el-input type="password" :placeholder="$t('newPassword')" v-model="form.password" autocomplete="new-password"/>
        <el-input type="password" :placeholder="$t('confirmPassword')" v-model="form.newPwd" autocomplete="new-password"/>
        <el-button type="primary" :loading="setPwdLoading" @click="submitPwd">{{ $t('save') }}</el-button>
      </div>
    </el-dialog>

    <!-- Set First Password (OAuth-created account, recent provider sign-in) -->
    <el-dialog v-model="initialPwdShow" :title="$t('setInitialPwdTitle')" width="380px">
      <div class="update-pwd">
        <p class="initial-pwd-desc">{{ $t('setInitialPwdDesc') }}</p>
        <el-input type="password" :placeholder="$t('newPassword')" v-model="initialPwdForm.password" autocomplete="new-password"/>
        <el-input type="password" :placeholder="$t('confirmPassword')" v-model="initialPwdForm.confirm" autocomplete="new-password"/>
        <el-button type="primary" :loading="initialPwdLoading" @click="submitInitialPwd">{{ $t('save') }}</el-button>
      </div>
    </el-dialog>

    <!-- 2FA Setup 3-Step Modal -->
    <el-dialog
      v-model="setupDialogVisible"
      @closed="authenticationChanged && signInAfterSecurityChange()"
      :title="$t('totpSetupTitle')"
      width="460px"
      destroy-on-close
      :close-on-click-modal="false"
      class="totp-setup-dialog"
    >
      <div class="setup-steps-wrapper">
        <el-steps :active="setupStep - 1" finish-status="success" simple style="margin-bottom: 20px;">
          <el-step :title="$t('totpStepBind')" />
          <el-step :title="$t('totpStepVerify')" />
          <el-step :title="$t('totpStepBackup')" />
        </el-steps>

        <!-- Step 1: Scan QR or copy Secret -->
        <div v-if="setupStep === 1" class="step-content">
          <div class="step-desc">{{ $t('totpScanDesc') }}</div>
          <div class="qr-container">
            <div v-if="qrLoading" class="qr-loading">
              <el-icon class="is-loading"><Loading /></el-icon>
            </div>
            <img v-else-if="qrCodeUrl" :src="qrCodeUrl" alt="TOTP QR Code" class="totp-qr-image" />
          </div>
          <div class="secret-box">
            <span class="secret-label">{{ $t('totpManualKey') }}</span>
            <div class="secret-display">
              <span class="secret-code">{{ setupData.secret }}</span>
              <el-button size="small" type="primary" plain @click="copySecret">
                {{ $t('copy') }}
              </el-button>
            </div>
          </div>
          <div class="dialog-footer-actions">
            <el-button type="primary" class="w-full" @click="setupStep = 2">
              {{ $t('totpNextStep') }}
            </el-button>
          </div>
        </div>

        <!-- Step 2: Input 6-digit Code -->
        <div v-else-if="setupStep === 2" class="step-content">
          <div class="step-desc">{{ $t('totpVerifyDesc') }}</div>
          <div class="verify-input-box">
            <el-input
              v-model="setupCode"
              maxlength="6"
              :placeholder="$t('totpCodePlaceholder')"
              class="totp-code-input"
              autofocus
              @keyup.enter="submitEnableTotp"
            />
          </div>
          <div class="dialog-footer-actions dual-actions">
            <el-button @click="setupStep = 1">{{ $t('backBtn') }}</el-button>
            <el-button type="primary" :loading="enableLoading" @click="submitEnableTotp">
              {{ $t('totpVerifyAndEnable') }}
            </el-button>
          </div>
        </div>

        <!-- Step 3: Backup Codes Presentation -->
        <div v-else-if="setupStep === 3" class="step-content">
          <el-alert
            :title="$t('totpBackupTitle')"
            type="success"
            :description="$t('totpBackupDesc')"
            show-icon
            :closable="false"
            style="margin-bottom: 16px;"
          />
          <div class="backup-codes-grid">
            <div
              v-for="(code, idx) in backupCodesList"
              :key="idx"
              class="backup-code-item"
            >
              {{ code }}
            </div>
          </div>
          <div class="backup-actions-toolbar">
            <el-button size="small" @click="copyAllBackupCodes">{{ $t('totpCopyAll') }}</el-button>
            <el-button size="small" @click="downloadBackupCodesTxt">{{ $t('totpDownloadTxt') }}</el-button>
            <el-button size="small" @click="printBackupCodes">{{ $t('totpPrint') }}</el-button>
          </div>
          <div class="dialog-footer-actions">
            <el-button type="primary" class="w-full" @click="finishSetup">
              {{ $t('totpDone') }}
            </el-button>
          </div>
        </div>
      </div>
    </el-dialog>

    <!-- View Backup Codes Modal -->
    <el-dialog
      v-model="viewBackupDialogVisible"
      :title="$t('viewBackupCodesBtn')"
      width="460px"
      destroy-on-close
    >
      <div v-if="viewBackupCodesList.length === 0 && !viewBackupVerified" class="password-verify-box">
        <div class="dialog-sub-desc">
          {{ $t('verifyPasswordToViewDesc') }}
        </div>
        <el-input
          type="password"
          :placeholder="$t('totpPasswordPlaceholder')"
          v-model="viewBackupPassword"
          autocomplete="off"
          @keyup.enter="submitViewBackupCodes"
        />
      </div>
      <div v-else class="codes-display-box">
        <div v-if="viewBackupCodesList.length > 0">
          <div class="backup-codes-grid">
            <div
              v-for="(code, idx) in viewBackupCodesList"
              :key="idx"
              class="backup-code-item"
            >
              {{ code }}
            </div>
          </div>
          <div class="backup-actions-toolbar">
            <el-button size="small" @click="copyViewBackupCodes">{{ $t('totpCopyAll') }}</el-button>
            <el-button size="small" @click="downloadViewBackupCodesTxt">{{ $t('totpDownloadTxt') }}</el-button>
            <el-button size="small" @click="printViewBackupCodes">{{ $t('totpPrint') }}</el-button>
          </div>
        </div>
        <div v-else class="no-codes-hint">
          <el-alert
            :title="$t('backupCodesDesc')"
            type="info"
            :closable="false"
            show-icon
          />
        </div>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <template v-if="!viewBackupVerified">
            <el-button @click="viewBackupDialogVisible = false">{{ $t('cancel') }}</el-button>
            <el-button type="primary" :loading="viewBackupLoading" @click="submitViewBackupCodes">
              {{ $t('confirm') }}
            </el-button>
          </template>
          <template v-else>
            <el-button type="primary" class="w-full" @click="viewBackupDialogVisible = false">
              {{ $t('totpDone') }}
            </el-button>
          </template>
        </div>
      </template>
    </el-dialog>

    <!-- Regenerate Backup Codes Modal -->
    <el-dialog
      v-model="regenDialogVisible"
      @closed="authenticationChanged && signInAfterSecurityChange()"
      :title="regenDialogMode === 'initial' ? $t('passkeyRecoveryCodesTitle') : $t('totpRegenTitle')"
      width="460px"
      destroy-on-close
    >
      <div v-if="regenResultCodes.length === 0" class="regen-modal-content">
        <div class="dialog-sub-desc">
          {{ regenDialogMode === 'initial' ? $t('passkeyRecoveryCodesDesc') : $t('totpRegenDesc') }}
        </div>
        <el-input
          type="password"
          :placeholder="$t('totpPasswordPlaceholder')"
          v-model="regenPassword"
          autocomplete="off"
          @keyup.enter="submitRegenBackupCodes"
        />
      </div>
      <div v-else class="regen-result-content">
        <el-alert
          :title="$t('totpBackupTitle')"
          type="success"
          :description="$t('totpBackupDesc')"
          show-icon
          :closable="false"
          style="margin-bottom: 16px;"
        />
        <div class="backup-codes-grid">
          <div
            v-for="(code, idx) in regenResultCodes"
            :key="idx"
            class="backup-code-item"
          >
            {{ code }}
          </div>
        </div>
        <div class="backup-actions-toolbar">
          <el-button size="small" @click="copyRegenBackupCodes">{{ $t('totpCopyAll') }}</el-button>
          <el-button size="small" @click="downloadRegenBackupCodesTxt">{{ $t('totpDownloadTxt') }}</el-button>
          <el-button size="small" @click="printRegenBackupCodes">{{ $t('totpPrint') }}</el-button>
        </div>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <template v-if="regenResultCodes.length === 0">
            <el-button @click="regenDialogVisible = false">{{ $t('cancel') }}</el-button>
            <el-button type="primary" :loading="regenLoading" @click="submitRegenBackupCodes">
              {{ $t('totpConfirmRegen') }}
            </el-button>
          </template>
          <template v-else>
            <el-button type="primary" class="w-full" @click="regenDialogVisible = false">
              {{ $t('totpDone') }}
            </el-button>
          </template>
        </div>
      </template>
    </el-dialog>

    <!-- Add Passkey / Security Key Modal -->
    <el-dialog
      v-model="addPasskeyDialogVisible"
      :title="$t('addSecurityKeyBtn')"
      width="440px"
      destroy-on-close
    >
      <div class="add-passkey-content" style="display: flex; flex-direction: column; gap: 16px;">
        <div class="dialog-sub-desc">
          {{ $t('passkeysDesc') }}
        </div>

        <div v-if="detectedPlatformName" class="platform-hint-box" style="background: rgba(59, 130, 246, 0.08); border-left: 3px solid #3b82f6; padding: 10px 12px; border-radius: 4px; font-size: 13px; color: var(--el-text-color-regular); line-height: 1.5; display: flex; align-items: center; gap: 8px;">
          <Icon icon="fluent:laptop-shield-20-regular" width="18" height="18" style="color: #3b82f6; flex-shrink: 0;" />
          <span>{{ $t('detectedPlatformPrefix') }}: <strong>{{ detectedPlatformName }}</strong> ({{ $t('saveToLocalDeviceHint') }})</span>
        </div>

        <div class="key-name-field">
          <span class="field-label" style="display: block; font-size: 13px; font-weight: 500; margin-bottom: 6px;">{{ $t('securityKeyName') }}</span>
          <el-input
            v-model="newPasskeyName"
            :placeholder="$t('securityKeyNamePlaceholder')"
            maxlength="40"
            autofocus
            @keyup.enter="handleCreatePasskey"
          />
        </div>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="addPasskeyDialogVisible = false">{{ $t('cancel') }}</el-button>
          <el-button type="primary" :loading="passkeyLoading" @click="handleCreatePasskey">
            {{ $t('continue') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- Approve Passkey via TOTP Modal -->
    <el-dialog
      v-model="approveDialogVisible"
      :title="$t('approvePasskeyModalTitle')"
      width="400px"
      destroy-on-close
    >
      <div class="approve-modal-content" style="display: flex; flex-direction: column; gap: 14px;">
        <div class="dialog-sub-desc">
          {{ $t('approvePasskeyModalDesc') }}
        </div>
        <el-input
          v-model="approveTotpCode"
          maxlength="6"
          :placeholder="$t('totpCodePlaceholder')"
          autofocus
          @keyup.enter="submitApprovePasskey"
        />
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="approveDialogVisible = false">{{ $t('cancel') }}</el-button>
          <el-button type="primary" :loading="approveLoading" @click="submitApprovePasskey">
            {{ $t('confirmApproveBtn') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- Disable 2FA Modal -->
    <el-dialog
      v-model="disableDialogVisible"
      :title="$t('totpDisableTitle')"
      width="400px"
      destroy-on-close
    >
      <div class="disable-modal-content">
        <div class="dialog-sub-desc">
          {{ $t('totpDisableDesc') }}
        </div>
        <div class="form-group" style="display: flex; flex-direction: column; gap: 14px;">
          <el-input
            type="password"
            :placeholder="$t('totpPasswordPlaceholder')"
            v-model="disableForm.password"
            autocomplete="off"
          />
          <el-input
            :placeholder="$t('totpCodeOrBackupPlaceholder')"
            v-model="disableForm.code"
            autocomplete="off"
            @keyup.enter="submitDisableTotp"
          />
        </div>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="disableDialogVisible = false">{{ $t('cancel') }}</el-button>
          <el-button type="danger" :loading="disableLoading" @click="submitDisableTotp">
            {{ $t('totpConfirmDisable') }}
          </el-button>
        </div>
      </template>
    </el-dialog>

    <!-- Re-authentication for a sensitive identity bind / unbind -->
    <el-dialog
      v-model="oauthReauth.visible"
      :title="oauthReauth.mode === 'bind' ? $t('linkedAccountBindTitle') : $t('linkedAccountUnbindTitle')"
      width="420px"
      destroy-on-close
    >
      <div class="oauth-reauth-body">
        <p class="oauth-reauth-desc">
          {{ oauthReauth.mode === 'bind'
            ? $t('linkedAccountBindReauthDesc', { provider: oauthReauth.providerName })
            : $t('linkedAccountUnbindReauthDesc', { provider: oauthReauth.providerName }) }}
        </p>

        <template v-if="oauthIdentities.login.hasPassword">
          <el-input
            type="password"
            :placeholder="$t('linkedAccountCurrentPassword')"
            v-model="oauthReauth.password"
            autocomplete="current-password"
          />
          <el-input
            v-if="oauthIdentities.login.totpEnabled"
            :placeholder="oauthReauth.isBackupCode ? $t('totpCodeOrBackupPlaceholder') : $t('totpCodePlaceholder')"
            v-model="oauthReauth.code"
            autocomplete="one-time-code"
            @keyup.enter="submitOauthReauth"
          />
          <el-checkbox
            v-if="oauthIdentities.login.totpEnabled"
            v-model="oauthReauth.isBackupCode"
          >
            {{ $t('linkedAccountUseBackupCode') }}
          </el-checkbox>
        </template>
        <p v-else class="oauth-reauth-hint">{{ $t('linkedAccountProviderReauthHint') }}</p>
      </div>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="oauthReauth.visible = false">{{ $t('cancel') }}</el-button>
          <el-button
            :type="oauthReauth.mode === 'unbind' ? 'danger' : 'primary'"
            :loading="oauthReauth.loading"
            @click="submitOauthReauth"
          >
            {{ $t('confirm') }}
          </el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import {
  securityReauthOptions,
  securityReauthenticate,
  resetPassword,
  userDelete,
  getInitialPasswordStatus,
  setInitialPassword,
  getTotpStatus,
  getTotpSetup,
  enableTotp,
  disableTotp,
  regenerateBackupCodes,
  viewBackupCodes,
  getPasskeySetup,
  registerPasskey,
  getPasskeyList,
  deletePasskey,
  updateTotp,
  approvePasskeyWithTotp,
  activateTimelockedPasskey,
  getPasskeyTestOptions,
  verifyPasskeyTest,
  getOauthIdentities,
  reauthOauthIdentity,
  startOauthIdentityBind,
  completeOauthIdentityBind,
  unbindOauthIdentity
} from "@/request/my.js";
import { useUserStore } from "@/store/user.js";
import { useSettingStore } from "@/store/setting.js";
import router from "@/router/index.js";
import { accountSetName } from "@/request/account.js";
import { useAccountStore } from "@/store/account.js";
import { useI18n } from "vue-i18n";
import { ElMessage, ElMessageBox } from 'element-plus';
import { Icon } from "@iconify/vue";
import QRCode from 'qrcode';
import { clearCurrentSession } from '@/utils/device-privacy.js';
import { deferForcedLogout } from '@/utils/auth.js';
import { normalizeUiLocale, formatUiDate } from '@/utils/ui-locale.js';
import TransportSecurity from './TransportSecurity.vue';

const { t } = useI18n()
const route = useRoute()
const accountStore = useAccountStore()
const userStore = useUserStore();
const settingStore = useSettingStore();
const setPwdLoading = ref(false)
const initialPwd = reactive({ canSet: false, windowMinutes: 15 })
const initialPwdShow = ref(false)
const initialPwdLoading = ref(false)
const initialPwdForm = reactive({ password: '', confirm: '' })
const setNameShow = ref(false)
const accountName = ref(null)

// Linked third-party sign-in identities. The list is the server's view; the UI
// never sends a userId and never caches an identity claim for later reuse.
const oauthIdentities = reactive({
  loading: true,
  providers: [],
  identities: [],
  login: { hasPassword: true, totpEnabled: false, identityCount: 0, canRemoveIdentity: true }
})

const oauthReauth = reactive({
  visible: false,
  mode: 'bind',
  provider: '',
  providerName: '',
  identityId: 0,
  password: '',
  code: '',
  isBackupCode: false,
  loading: false
})

const OAUTH_PROVIDER_FALLBACK = {
  github: { name: 'GitHub', icon: 'mdi:github' },
  google: { name: 'Google', icon: 'logos:google-icon' },
  microsoft: { name: 'Microsoft', icon: 'logos:microsoft-icon' },
  apple: { name: 'Apple', icon: 'ic:baseline-apple' },
  custom: { name: 'Custom SSO', icon: 'fluent:shield-keyhole-20-filled' },
  linuxdo: { name: 'LinuxDo', icon: 'simple-icons:linux' }
}

function providerFallback(provider) {
  return OAUTH_PROVIDER_FALLBACK[provider] || { name: provider, icon: 'fluent:shapes-20-regular' }
}

const oauthIdentityRows = computed(() => {
  const rows = oauthIdentities.providers.map(item => ({
    key: item.key,
    name: item.name,
    icon: item.icon,
    identity: oauthIdentities.identities.find(identity => identity.provider === item.key) || null
  }))

  // Identities bound to a provider that the operator has since disabled must
  // still be visible and removable.
  for (const identity of oauthIdentities.identities) {
    if (!rows.some(row => row.key === identity.provider)) {
      const fallback = providerFallback(identity.provider)
      rows.push({
        key: identity.provider,
        name: fallback.name,
        icon: fallback.icon,
        identity
      })
    }
  }
  return rows
})

const passwordChangedText = computed(() => {
  const ts = userStore.user.passwordUpdatedAt || userStore.user.createTime
  if (!ts) return ''
  try {
  const lang = normalizeUiLocale(settingStore.lang || 'zh')
  const formatted = formatUiDate(ts, lang, { year: 'numeric', month: 'numeric', day: 'numeric' })
  return t('lastChangedAt', { time: formatted === '-' ? ts : formatted })
  } catch (e) {
    return t('lastChangedAt', { time: ts })
  }
})

defineOptions({
  name: 'setting'
})

// ==========================================
// 2FA Reactive State & Methods
// ==========================================
function isGlobal2FAEnabled() {
  const settings = settingStore.settings;
  if (!settings) return false;
  const mode = Number(settings.allMailMode);
  if (mode === 0 || mode === 2) return true;
  if (mode === 1) return Number(settings.totp) !== 0;
  return false;
}

const totpLoading = ref(false)
const totpStatus = reactive({
  globalEnabled: isGlobal2FAEnabled(),
  enabled: false,
  totpConfigured: false,
  backupCodesRemaining: 0,
  securityKeysCount: 0,
  createdAt: null
})

const passkeyList = ref([])
const addPasskeyDialogVisible = ref(false)
const newPasskeyName = ref('')
const passkeyLoading = ref(false)
const detectedPlatformName = ref('')
const testingKeyId = ref(null)
const activatingKeyId = ref(null)
const approveDialogVisible = ref(false)
const approvingKey = ref(null)
const approveTotpCode = ref('')
const approveLoading = ref(false)

const setupDialogVisible = ref(false)
const setupStep = ref(1)
const setupData = reactive({
  secret: '',
  otpauthUri: ''
})
const qrLoading = ref(false)
const qrCodeUrl = ref('')
const setupCode = ref('')
const enableLoading = ref(false)
const backupCodesList = ref([])

const viewBackupDialogVisible = ref(false)
const viewBackupPassword = ref('')
const viewBackupLoading = ref(false)
const viewBackupVerified = ref(false)
const viewBackupCodesList = ref([])

const disableDialogVisible = ref(false)
const disableLoading = ref(false)
const disableForm = reactive({
  password: '',
  code: ''
})

const regenDialogVisible = ref(false)
const regenDialogMode = ref('regen')
const regenLoading = ref(false)
const regenPassword = ref('')
const regenResultCodes = ref([])

function formatDate(isoStr) {
  if (!isoStr) return '-';
  const lang = normalizeUiLocale(settingStore.lang || 'zh')
  const formatted = formatUiDate(isoStr, lang, { year: 'numeric', month: 'short', day: 'numeric' })
  return formatted === '-' ? isoStr : formatted
}

const fetchTotpStatus = async () => {
  try {
    const res = await getTotpStatus();
    if (res) {
      totpStatus.globalEnabled = res.globalEnabled ?? isGlobal2FAEnabled();
      totpStatus.enabled = !!res.enabled;
      totpStatus.totpConfigured = res.totpConfigured ?? (res.enabled && (res.backupCodesRemaining > 0 || res.createdAt));
      totpStatus.backupCodesRemaining = res.backupCodesRemaining || 0;
      totpStatus.securityKeysCount = res.securityKeysCount || 0;
      totpStatus.createdAt = res.createdAt || null;
    }
  } catch (err) {
    console.error('Failed to load TOTP status:', err);
  }
}

const fetchPasskeys = async () => {
  try {
    const res = await getPasskeyList();
    passkeyList.value = Array.isArray(res) ? res : [];
  } catch (err) {
    console.error('Failed to load passkeys:', err);
  }
}

const fetchOauthIdentities = async () => {
  try {
    const res = await getOauthIdentities()
    if (res) {
      oauthIdentities.providers = Array.isArray(res.providers) ? res.providers : []
      oauthIdentities.identities = Array.isArray(res.identities) ? res.identities : []
      oauthIdentities.login = {
        hasPassword: res.login ? res.login.hasPassword !== false : true,
        totpEnabled: Boolean(res.login && res.login.totpEnabled),
        identityCount: res.login && Number.isFinite(res.login.identityCount) ? res.login.identityCount : oauthIdentities.identities.length,
        canRemoveIdentity: res.login ? res.login.canRemoveIdentity !== false : true
      }
    }
  } catch (err) {
    console.error('Failed to load linked third-party identities:', err)
  } finally {
    oauthIdentities.loading = false
  }
}

const resetOauthReauth = () => {
  oauthReauth.password = ''
  oauthReauth.code = ''
  oauthReauth.isBackupCode = false
  oauthReauth.loading = false
}

const openOauthBind = (row) => {
  resetOauthReauth()
  oauthReauth.mode = 'bind'
  oauthReauth.provider = row.key
  oauthReauth.providerName = row.name
  oauthReauth.identityId = 0
  oauthReauth.visible = true
}

const openOauthUnbind = (row) => {
  if (!row.identity) return
  if (oauthIdentities.identities.length <= 1 && !oauthIdentities.login.hasPassword) {
    ElMessage({
      message: t('linkedAccountLastMethodHint'),
      type: 'warning',
      plain: true
    })
    return
  }
  resetOauthReauth()
  oauthReauth.mode = 'unbind'
  oauthReauth.provider = row.key
  oauthReauth.providerName = row.identity.name || row.name
  oauthReauth.identityId = row.identity.id
  oauthReauth.visible = true
}

const submitOauthReauth = async () => {
  const payload = {}
  if (oauthIdentities.login.hasPassword) {
    if (!oauthReauth.password) {
      ElMessage({ message: t('linkedAccountCurrentPassword'), type: 'warning', plain: true })
      return
    }
    payload.password = oauthReauth.password
    if (oauthIdentities.login.totpEnabled) {
      const code = (oauthReauth.code || '').trim()
      if (!code) {
        ElMessage({ message: t('totpCodePlaceholder'), type: 'warning', plain: true })
        return
      }
      payload.code = code
      payload.isBackupCode = oauthReauth.isBackupCode === true
    }
  }

  oauthReauth.loading = true
  try {
    const grant = await sensitiveGrant(oauthReauth.mode === 'bind' ? 'oauth_bind' : 'oauth_unbind',
      oauthReauth.mode === 'bind' ? oauthReauth.provider : String(oauthReauth.identityId), payload)
    if (!grant || !grant.stepUpToken) {
      throw new Error('missing step-up grant')
    }

    if (oauthReauth.mode === 'bind') {
      // The callback returns to the same account slot. Without this the URL
      // has no /mail/u/N/ prefix and the app falls back to slot 0, switching
      // the session out from under a claim bound to another account.
      const accountMatch = window.location.pathname.match(/\/mail\/u\/(\d+)/)
      const accountIndex = accountMatch ? Number(accountMatch[1]) : 0
      const started = await startOauthIdentityBind({
        provider: oauthReauth.provider,
        stepUpToken: grant.stepUpToken,
        accountIndex
      })
      if (!started || !started.url) {
        throw new Error('missing authorization url')
      }
      // Full-page navigation: the provider must redirect back to the Worker
      // callback, which then returns to this settings page with a one-time
      // claim in the URL fragment.
      window.location.assign(started.url)
      return
    }

    await unbindOauthIdentity(oauthReauth.identityId, grant.stepUpToken)
    ElMessage({ message: t('linkedAccountUnbindSuccess'), type: 'success', plain: true })
    oauthReauth.visible = false
    signInAfterSecurityChange()
  } catch (err) {
    // The axios interceptor already surfaced the server message.
  } finally {
    oauthReauth.loading = false
  }
}

// The provider callback lands on /mail/u/N/#settings/security?oauth_bind=<outcome>
// with the one-time claim in the same fragment. The claim is a bearer credential:
// read it, scrub the address bar, and never keep it in component state longer
// than the single request that spends it.
const consumeOauthBindReturn = async () => {
  const outcome = route.query && route.query.oauth_bind ? String(route.query.oauth_bind) : ''
  const hash = window.location.hash || ''
  let claim = ''
  if (route.query && typeof route.query.oauth_link === 'string') {
    claim = route.query.oauth_link
  } else {
    // Accept the pre-convergence shape (#oauth_link=<claim>) so a link already
    // issued before the upgrade still completes instead of being silently lost.
    const marker = '#oauth_link='
    if (hash.startsWith(marker)) {
      try {
        claim = decodeURIComponent(hash.slice(marker.length).split('&')[0])
      } catch (e) {
        claim = ''
      }
    }
  }
  if (!outcome && !claim) return

  try {
    window.history.replaceState({}, '', `${window.location.pathname}#oauthIdentities`)
  } catch (e) {}

  if (claim) {
    try {
      await completeOauthIdentityBind(claim)
      signInAfterSecurityChange()
      ElMessage({ message: t('linkedAccountBindSuccess'), type: 'success', plain: true })
      return
    } catch (err) {
      // The interceptor shows the reason (already used, expired, conflict).
    }
  } else if (outcome === 'already') {
    ElMessage({ message: t('linkedAccountBindAlready'), type: 'info', plain: true })
  } else if (outcome === 'conflict') {
    ElMessage({ message: t('linkedAccountBindConflict'), type: 'error', plain: true })
  } else if (outcome === 'error') {
    ElMessage({ message: t('linkedAccountBindFailed'), type: 'error', plain: true })
  }

  await fetchOauthIdentities()
}

onMounted(() => {
  if (route.query && route.query.action === 'change-password') {
    pwdShow.value = true;
  }
  fetchTotpStatus();
  fetchPasskeys();
  fetchInitialPasswordStatus();
  fetchOauthIdentities().then(() => consumeOauthBindReturn());
})

// Grants are never reused across operations or kept after their single request.
async function sensitiveGrant(operation, target = 'self', supplied = {}) {
  const options = await securityReauthOptions({ operation, target });
  let password = supplied.password || '';
  if (!password && oauthIdentities.login.hasPassword) {
    const answer = await ElMessageBox.prompt(t('linkedAccountCurrentPassword'), t('securitySetting'), {
      inputType: 'password', inputValidator: value => !!value || t('emptyPwdMsg'),
      confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), closeOnClickModal: false
    });
    password = answer.value;
  }
  const proof = { operation, target, password, challengeToken: options.challengeToken };
  if (options.hasFactor) {
    if (supplied.code || options.hasTotp || !options.allowCredentials?.length) {
      const code = supplied.code || (await ElMessageBox.prompt(t('totpCodeOrBackupPlaceholder'), t('securitySetting'), {
        inputValidator: value => /^(?:\d{6}|[A-Z2-9]{4}-?[A-Z2-9]{4})$/i.test((value || '').trim()) || t('totpCodePlaceholder'),
        confirmButtonText: t('confirm'), cancelButtonText: t('cancel')
      })).value;
      proof.code = code.trim();
      proof.isBackupCode = supplied.isBackupCode === true || !/^\d{6}$/.test(proof.code);
    } else {
      const assertion = await navigator.credentials.get({ publicKey: {
        challenge: base64UrlToBuffer(options.challenge), rpId: options.rpId,
        allowCredentials: options.allowCredentials.map(key => ({ ...key, id: base64UrlToBuffer(key.id) })),
        userVerification: 'required', timeout: 60000
      }});
      if (!assertion) throw new Error(t('passkeyTestFailed'));
      Object.assign(proof, { isPasskey: true, credentialId: bufferToBase64Url(assertion.rawId),
        clientDataJSON: bufferToBase64Url(assertion.response.clientDataJSON),
        authenticatorData: bufferToBase64Url(assertion.response.authenticatorData),
        signature: bufferToBase64Url(assertion.response.signature) });
    }
  }
  return operation.startsWith('oauth_') ? reauthOauthIdentity(proof) : securityReauthenticate(proof);
}
const authenticationChanged = ref(false);
let releaseSecurityLogout = null;
function deferSecurityLogout() {
  if (!releaseSecurityLogout) releaseSecurityLogout = deferForcedLogout();
}
function releaseSecurityLogoutHold() {
  if (releaseSecurityLogout) releaseSecurityLogout();
  releaseSecurityLogout = null;
}
function signInAfterSecurityChange() {
  authenticationChanged.value = true;
  clearCurrentSession({ email: userStore.user.email });
  releaseSecurityLogoutHold();
  window.location.replace('/login/');
}

const startTotpSetup = async () => {
  totpLoading.value = true;
  setupStep.value = 1;
  setupCode.value = '';
  backupCodesList.value = [];
  qrLoading.value = true;
  setupDialogVisible.value = true;

  try {
    const operation = totpStatus.totpConfigured ? 'totp_update' : 'totp_enable';
    const grant = await sensitiveGrant(operation);
    const data = await getTotpSetup({ operation, stepUpToken: grant.stepUpToken });
    if (data) {
      setupData.setupToken = data.setupToken;
      setupData.operation = data.operation;
      setupData.secret = data.secret;
      setupData.otpauthUri = data.otpauthUri;

      qrCodeUrl.value = await QRCode.toDataURL(data.otpauthUri, {
        width: 180,
        margin: 1,
        color: {
          dark: '#1e293b',
          light: '#ffffff'
        }
      });
    }
  } catch (err) {
    ElMessage({
      message: err.message || 'Failed to initialize TOTP setup',
      type: 'error',
      plain: true
    });
    setupDialogVisible.value = false;
  } finally {
    totpLoading.value = false;
    qrLoading.value = false;
  }
}

const copySecret = () => {
  if (setupData.secret) {
    navigator.clipboard.writeText(setupData.secret).then(() => {
      ElMessage({
        message: t('totpKeyCopySuccess') || 'Secret key copied',
        type: 'success',
        plain: true
      });
    });
  }
}

const submitEnableTotp = async () => {
  if (!/^\d{6}$/.test(setupCode.value.trim())) {
    ElMessage({
      message: t('totpCodePlaceholder'),
      type: 'error',
      plain: true
    });
    return;
  }

  enableLoading.value = true;
  try {
    deferSecurityLogout();
    const payload = { code: setupCode.value.trim(), setupToken: setupData.setupToken };
    const res = await (setupData.operation === 'totp_update' ? updateTotp(payload) : enableTotp(payload));
    authenticationChanged.value = true;
    backupCodesList.value = res.backupCodes || [];
    setupStep.value = 3;
  } catch (err) {
    ElMessage({
      message: err.message || t('totpCodeInvalid'),
      type: 'error',
      plain: true
    });
  } finally {
    enableLoading.value = false;
    if (!authenticationChanged.value) releaseSecurityLogoutHold();
  }
}

const copyAllBackupCodes = () => {
  const text = backupCodesList.value.join('\n');
  navigator.clipboard.writeText(text).then(() => {
    ElMessage({
      message: t('totpCopySuccess'),
      type: 'success',
      plain: true
    });
  });
}

const downloadBackupCodesTxt = () => {
  const text = `EpoCanvas Mail 2FA Recovery Backup Codes\nGenerated at: ${new Date().toISOString()}\n\n` +
    backupCodesList.value.map((c, i) => `${i + 1}. ${c}`).join('\n') +
    '\n\n* Each code can be used only once.';
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `epomail-backup-codes-${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

const printBackupCodes = () => {
  const printWindow = window.open('', '_blank', 'noopener,noreferrer');
  if (!printWindow) return;
  const safeCodes = backupCodesList.value.map(code => escapeHtml(code));
  printWindow.document.write(`
    <html>
      <head>
        <title>EpoCanvas Mail 2FA Backup Codes</title>
        <style>
          body { font-family: monospace; padding: 40px; }
          h2 { color: #333; }
          .code-item { font-size: 16px; padding: 6px 0; }
        </style>
      </head>
      <body>
        <h2>🛡️ EpoCanvas Mail 2FA Recovery Backup Codes</h2>
        <p>Keep these codes safe. Each code can be used only once.</p>
        <hr/>
        <ol>
          ${safeCodes.map(code => `<li class="code-item"><strong>${code}</strong></li>`).join('')}
        </ol>
      </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

const finishSetup = () => {
  setupDialogVisible.value = false;
  if (authenticationChanged.value) signInAfterSecurityChange();
}

// ==========================================
// View Backup Codes
// ==========================================
const openViewBackupCodesModal = () => {
  viewBackupPassword.value = '';
  viewBackupCodesList.value = [];
  viewBackupVerified.value = false;
  viewBackupDialogVisible.value = true;
}

const submitViewBackupCodes = async () => {
  if (oauthIdentities.login.hasPassword && !viewBackupPassword.value) {
    ElMessage({
      message: t('emptyPwdMsg') || 'Please enter password',
      type: 'error',
      plain: true
    });
    return;
  }

  viewBackupLoading.value = true;
  try {
    const grant = await sensitiveGrant('backup_view', 'self', { password: viewBackupPassword.value });
    const res = await viewBackupCodes({ stepUpToken: grant.stepUpToken });
    viewBackupPassword.value = '';
    viewBackupVerified.value = true;
    if (res && Array.isArray(res.backupCodes) && res.backupCodes.length > 0) {
      viewBackupCodesList.value = res.backupCodes;
    } else {
      viewBackupCodesList.value = [];
    }
  } catch (err) {
    ElMessage({
      message: err.message || 'Verification failed',
      type: 'error',
      plain: true
    });
  } finally {
    viewBackupLoading.value = false;
  }
}

const copyViewBackupCodes = () => {
  const text = viewBackupCodesList.value.join('\n');
  navigator.clipboard.writeText(text).then(() => {
    ElMessage({
      message: t('totpCopySuccess'),
      type: 'success',
      plain: true
    });
  });
}

const downloadViewBackupCodesTxt = () => {
  const text = `EpoCanvas Mail 2FA Recovery Backup Codes\nExported at: ${new Date().toISOString()}\n\n` +
    viewBackupCodesList.value.map((c, i) => `${i + 1}. ${c}`).join('\n') +
    '\n\n* Each code can be used only once.';
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `epomail-backup-codes-${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

const printViewBackupCodes = () => {
  const printWindow = window.open('', '_blank', 'noopener,noreferrer');
  if (!printWindow) return;
  const safeCodes = viewBackupCodesList.value.map(code => escapeHtml(code));
  printWindow.document.write(`
    <html>
      <head>
        <title>EpoCanvas Mail 2FA Backup Codes</title>
        <style>
          body { font-family: monospace; padding: 40px; }
          h2 { color: #333; }
          .code-item { font-size: 16px; padding: 6px 0; }
        </style>
      </head>
      <body>
        <h2>🛡️ EpoCanvas Mail 2FA Recovery Backup Codes</h2>
        <p>Keep these codes safe. Each code can be used only once.</p>
        <hr/>
        <ol>
          ${safeCodes.map(code => `<li class="code-item"><strong>${code}</strong></li>`).join('')}
        </ol>
      </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

// ==========================================
// Passkeys & Security Keys (WebAuthn)
// ==========================================
function bufferToBase64Url(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlToBuffer(base64url) {
  let base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4 !== 0) {
    base64 += '=';
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

const detectPlatformDisplayName = () => {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (/Windows/i.test(ua)) return t('keyNameWindowsHello');
  if (/Macintosh|Mac OS/i.test(ua)) return t('keyNameMacTouchId');
  if (/iPhone|iPad/i.test(ua)) return t('keyNameAppleIos');
  if (/Android/i.test(ua)) return t('keyNameAndroid');
  if (/Linux/i.test(ua)) return t('keyNameLinux');
  return t('saveToLocalDeviceHint') || t('keyNameDefault');
};

const detectDefaultKeyName = () => {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (/Windows/i.test(ua)) return t('keyNameWindowsHello');
  if (/Macintosh|Mac OS/i.test(ua)) return t('keyNameMacTouchId');
  if (/iPhone|iPad/i.test(ua)) return t('keyNameAppleIos');
  if (/Android/i.test(ua)) return t('keyNameAndroid');
  if (/Linux/i.test(ua)) return t('keyNameLinux');
  return t('keyNameDefault');
};

const openAddPasskeyModal = () => {
  newPasskeyName.value = detectDefaultKeyName();
  detectedPlatformName.value = detectPlatformDisplayName();
  addPasskeyDialogVisible.value = true;
};

const handleCreatePasskey = async () => {
  if (!window.PublicKeyCredential) {
    ElMessage({
      message: t('passkeyUnsupported') || 'WebAuthn is not supported in this browser',
      type: 'warning',
      plain: true
    });
    return;
  }

  passkeyLoading.value = true;
  try {
    const grant = await sensitiveGrant('passkey_add');
    const setupData = await getPasskeySetup({ stepUpToken: grant.stepUpToken });
    if (!setupData || !setupData.challenge) {
      throw new Error('Failed to obtain challenge');
    }

    const challengeBytes = base64UrlToBuffer(setupData.challenge);
    let userIdBytes;
    try {
      userIdBytes = base64UrlToBuffer(setupData.user.id);
      if (userIdBytes.length < 16) {
        const padded = new Uint8Array(32);
        padded.set(userIdBytes);
        userIdBytes = padded;
      }
    } catch (e) {
      userIdBytes = new TextEncoder().encode(setupData.user.id || 'epomail_uid');
      if (userIdBytes.length < 16) {
        const padded = new Uint8Array(32);
        padded.set(userIdBytes);
        userIdBytes = padded;
      }
    }

    const currentHost = window.location.hostname;
    let effectiveRpId = setupData.rp?.id;
    if (!effectiveRpId || (effectiveRpId !== currentHost && !currentHost.endsWith('.' + effectiveRpId))) {
      effectiveRpId = currentHost;
    }

    const authSelection = {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
      authenticatorAttachment: 'platform',
      ...(setupData.authenticatorSelection || {})
    };

    let credential;
    try {
      // First attempt: create with backend-configured platform authenticator (saves to local device)
      credential = await navigator.credentials.create({
        publicKey: {
          challenge: challengeBytes,
          rp: {
            name: setupData.rp?.name || 'EpoCanvas Mail',
            id: effectiveRpId
          },
          user: {
            id: userIdBytes,
            name: setupData.user.name,
            displayName: setupData.user.displayName
          },
          pubKeyCredParams: setupData.pubKeyCredParams || [
            { type: 'public-key', alg: -7 },   // ES256
            { type: 'public-key', alg: -257 }, // RS256
            { type: 'public-key', alg: -37 },  // PS256 (Windows Hello)
            { type: 'public-key', alg: -8 }    // Ed25519
          ],
          authenticatorSelection: authSelection,
          timeout: setupData.timeout || 60000,
          attestation: 'none'
        }
      });
    } catch (createErr) {
      // Graceful fallback: If platform attachment failed because machine has no local platform authenticator
      if (authSelection.authenticatorAttachment === 'platform' && createErr.name === 'NotSupportedError') {
        const fallbackAuthSelection = { ...authSelection };
        delete fallbackAuthSelection.authenticatorAttachment;
        credential = await navigator.credentials.create({
          publicKey: {
            challenge: challengeBytes,
            rp: {
              name: setupData.rp?.name || 'EpoCanvas Mail',
              id: effectiveRpId
            },
            user: {
              id: userIdBytes,
              name: setupData.user.name,
              displayName: setupData.user.displayName
            },
            pubKeyCredParams: setupData.pubKeyCredParams,
            authenticatorSelection: fallbackAuthSelection,
            timeout: setupData.timeout || 60000,
            attestation: 'none'
          }
        });
      } else {
        throw createErr;
      }
    }

    if (!credential) {
      throw new Error('Passkey creation cancelled');
    }

    const clientDataJSON = bufferToBase64Url(credential.response.clientDataJSON);
    const attestationObject = bufferToBase64Url(credential.response.attestationObject);
    const credentialId = bufferToBase64Url(credential.rawId);
    const transports = credential.response.getTransports ? credential.response.getTransports() : [];

    const regResult = await registerPasskey({
      name: newPasskeyName.value || 'Security Key',
      setupToken: setupData.setupToken,
      credentialId,
      clientDataJSON,
      attestationObject,
      transports
    });

    if (Array.isArray(regResult?.backupCodes) && regResult.backupCodes.length > 0) {
      regenDialogMode.value = 'initial';
      regenResultCodes.value = regResult.backupCodes;
      authenticationChanged.value = true;
      regenDialogVisible.value = true;
      addPasskeyDialogVisible.value = false;
      return;
    }

    if (regResult && regResult.status === 'pending_verification') {
      ElMessage({
        message: t('passkeyRegisterTimelockedNotice') || '通行密钥已创建！由于这是新设备，密钥已进入 30 天安全观察期，您可以通过已有身份验证器立即核准生效。',
        type: 'warning',
        duration: 5000,
        plain: true
      });
    } else {
      ElMessage({
        message: t('passkeyRegisterSuccess') || '通行密钥添加成功！已保存在本地设备。',
        type: 'success',
        plain: true
      });
    }

    addPasskeyDialogVisible.value = false;
    signInAfterSecurityChange();
  } catch (err) {
    if (err.name === 'NotAllowedError') {
      ElMessage({
        message: t('passkeyOperationCancelledOrNotAllowed') || '操作已取消或设备暂未就绪。请确认已设置系统 PIN/生物识别（如 Windows Hello）后重试。',
        type: 'info',
        plain: true
      });
    } else if (err.name === 'InvalidStateError') {
      ElMessage({
        message: t('passkeyAlreadyRegistered') || '该设备或安全密钥已在此账号注册，无需重复添加。',
        type: 'warning',
        plain: true
      });
    } else {
      ElMessage({
        message: err.message || t('passkeyRegisterFailed') || '安全密钥注册失败，请重试',
        type: 'error',
        plain: true
      });
    }
  } finally {
    passkeyLoading.value = false;
  }
};

const handleTestPasskey = async (key) => {
  if (!window.PublicKeyCredential) {
    ElMessage({
      message: t('passkeyUnsupported') || 'WebAuthn is not supported in this browser',
      type: 'warning',
      plain: true
    });
    return;
  }

  testingKeyId.value = key.id;
  try {
    const res = await getPasskeyTestOptions(key.id);
    if (!res || !res.challenge) {
      throw new Error('Failed to obtain challenge');
    }

    const challengeBytes = base64UrlToBuffer(res.challenge);
    const allowCreds = (res.allowCredentials || []).map(c => ({
      id: base64UrlToBuffer(c.id),
      type: 'public-key'
    }));

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: challengeBytes,
        rpId: res.rpId || window.location.hostname,
        allowCredentials: allowCreds,
        userVerification: 'required',
        timeout: 60000
      }
    });

    if (!assertion) {
      throw new Error('Test cancelled');
    }

    const clientDataJSON = bufferToBase64Url(assertion.response.clientDataJSON);
    const authenticatorData = bufferToBase64Url(assertion.response.authenticatorData);
    const signature = bufferToBase64Url(assertion.response.signature);

    await verifyPasskeyTest(key.id, {
      challengeToken: res.challengeToken,
      credentialId: bufferToBase64Url(assertion.rawId),
      clientDataJSON,
      authenticatorData,
      signature
    });

    ElMessage({
      message: t('passkeyTestSuccess') || '通行密钥测试成功！当前设备签名有效且完全正常可用。',
      type: 'success',
      plain: true
    });
  } catch (err) {
    if (err.name === 'NotAllowedError') {
      ElMessage({
        message: t('passkeyOperationCancelledOrNotAllowed') || '操作已取消或设备暂未就绪',
        type: 'info',
        plain: true
      });
    } else {
      ElMessage({
        message: err.message || t('passkeyTestFailed') || '通行密钥测试失败',
        type: 'error',
        plain: true
      });
    }
  } finally {
    testingKeyId.value = null;
  }
};

const openApprovePasskeyModal = (key) => {
  approvingKey.value = key;
  approveTotpCode.value = '';
  approveDialogVisible.value = true;
};

const submitApprovePasskey = async () => {
  if (!approveTotpCode.value || approveTotpCode.value.trim().length !== 6) {
    ElMessage({
      message: t('totpCodePlaceholder'),
      type: 'error',
      plain: true
    });
    return;
  }

  approveLoading.value = true;
  try {
    const grant = await sensitiveGrant('passkey_approve', approvingKey.value.id, { code: approveTotpCode.value.trim() });
    await approvePasskeyWithTotp(approvingKey.value.id, { stepUpToken: grant.stepUpToken });
    ElMessage({
      message: t('passkeyApprovedSuccess') || '通行密钥已通过身份验证器核准并立即生效！',
      type: 'success',
      plain: true
    });
    approveDialogVisible.value = false;
    signInAfterSecurityChange();
  } catch (err) {
    ElMessage({
      message: err.message || t('totpCodeInvalid'),
      type: 'error',
      plain: true
    });
  } finally {
    approveLoading.value = false;
  }
};

const handleActivateTimelock = async (key) => {
  activatingKeyId.value = key.id;
  try {
    const grant = await sensitiveGrant('passkey_activate', key.id);
    await activateTimelockedPasskey(key.id, { stepUpToken: grant.stepUpToken });
    ElMessage({
      message: t('passkeyActivatedSuccess') || '通行密钥已成功转正生效！',
      type: 'success',
      plain: true
    });
    signInAfterSecurityChange();
  } catch (err) {
    ElMessage({
      message: err.message || t('passkeyActivationFailed'),
      type: 'error',
      plain: true
    });
  } finally {
    activatingKeyId.value = null;
  }
};

const confirmDeletePasskey = (key) => {
  ElMessageBox.confirm(
    t('deleteSecurityKeyConfirm', { name: key.name }) || `Are you sure you want to remove security key "${key.name}"?`,
    t('deleteSecurityKey'),
    {
      confirmButtonText: t('confirm'),
      cancelButtonText: t('cancel'),
      type: 'warning'
    }
  ).then(async () => {
    try {
      const grant = await sensitiveGrant('passkey_delete', key.id);
      await deletePasskey(key.id, { stepUpToken: grant.stepUpToken });
      ElMessage({
        message: t('passkeyDeleteSuccess') || 'Security key removed',
        type: 'success',
        plain: true
      });
      signInAfterSecurityChange();
    } catch (err) {
      ElMessage({
        message: err.message || 'Failed to delete security key',
        type: 'error',
        plain: true
      });
    }
  });
};

// ==========================================
// Disable TOTP
// ==========================================
const openDisableTotpModal = () => {
  disableForm.password = '';
  disableForm.code = '';
  disableDialogVisible.value = true;
}

const submitDisableTotp = async () => {
  if (oauthIdentities.login.hasPassword && !disableForm.password) {
    ElMessage({
      message: t('totpDisableParamsEmpty') || 'Please enter password and verification code',
      type: 'error',
      plain: true
    });
    return;
  }

  disableLoading.value = true;
  try {
    const grant = await sensitiveGrant('totp_disable', 'self', disableForm);
    await disableTotp({ stepUpToken: grant.stepUpToken });
    ElMessage({
      message: t('saveSuccessMsg'),
      type: 'success',
      plain: true
    });
    disableDialogVisible.value = false;
    signInAfterSecurityChange();
  } catch (err) {
    ElMessage({
      message: err.message || 'Failed to disable 2FA',
      type: 'error',
      plain: true
    });
  } finally {
    disableLoading.value = false;
  }
}

// ==========================================
// Regenerate Backup Codes
// ==========================================
const openRegenBackupModal = () => {
  regenPassword.value = '';
  regenResultCodes.value = [];
  regenDialogMode.value = 'regen';
  regenDialogVisible.value = true;
}

const submitRegenBackupCodes = async () => {
  if (oauthIdentities.login.hasPassword && !regenPassword.value) {
    ElMessage({
      message: t('emptyPwdMsg'),
      type: 'error',
      plain: true
    });
    return;
  }

  regenLoading.value = true;
  try {
    const grant = await sensitiveGrant('backup_regenerate', 'self', { password: regenPassword.value });
    deferSecurityLogout();
    const res = await regenerateBackupCodes({ stepUpToken: grant.stepUpToken });
    regenPassword.value = '';
    authenticationChanged.value = true;
    regenResultCodes.value = res.backupCodes || [];
  } catch (err) {
    ElMessage({
      message: err.message || 'Failed to regenerate backup codes',
      type: 'error',
      plain: true
    });
  } finally {
    regenLoading.value = false;
    if (!authenticationChanged.value) releaseSecurityLogoutHold();
  }
}

const copyRegenBackupCodes = () => {
  const text = regenResultCodes.value.join('\n');
  navigator.clipboard.writeText(text).then(() => {
    ElMessage({
      message: t('totpCopySuccess'),
      type: 'success',
      plain: true
    });
  });
}

const downloadRegenBackupCodesTxt = () => {
  const text = `EpoCanvas Mail 2FA Recovery Backup Codes (Regenerated)\nGenerated at: ${new Date().toISOString()}\n\n` +
    regenResultCodes.value.map((c, i) => `${i + 1}. ${c}`).join('\n') +
    '\n\n* Old backup codes are now void. Each new code can be used only once.';
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `epomail-backup-codes-${Date.now()}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

const printRegenBackupCodes = () => {
  const printWindow = window.open('', '_blank', 'noopener,noreferrer');
  if (!printWindow) return;
  const safeCodes = regenResultCodes.value.map(code => escapeHtml(code));
  printWindow.document.write(`
    <html>
      <head>
        <title>EpoCanvas Mail 2FA Backup Codes</title>
        <style>
          body { font-family: monospace; padding: 40px; }
          h2 { color: #333; }
          .code-item { font-size: 16px; padding: 6px 0; }
        </style>
      </head>
      <body>
        <h2>🛡️ EpoCanvas Mail 2FA Recovery Backup Codes (Regenerated)</h2>
        <p>Old backup codes have been invalidated. Keep these codes safe.</p>
        <hr/>
        <ol>
          ${safeCodes.map(code => `<li class="code-item"><strong>${code}</strong></li>`).join('')}
        </ol>
      </body>
    </html>
  `);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==========================================
// Account Settings
// ==========================================
function showSetName() {
  accountName.value = userStore.user.name
  setNameShow.value = true
}

function setName() {
  if (!accountName.value) {
    ElMessage({
      message: t('emptyUserNameMsg'),
      type: 'error',
      plain: true,
    })
    return;
  }

  setNameShow.value = false
  let name = accountName.value

  if (name === userStore.user.name) {
    return
  }

  userStore.user.name = accountName.value

  accountSetName(userStore.user.account.accountId, name).then(() => {
    ElMessage({
      message: t('saveSuccessMsg'),
      type: 'success',
      plain: true,
    })
    accountStore.changeUserAccountName = name
  }).catch(() => {
    userStore.user.name = name
  })
}

const pwdShow = ref(false)
const form = reactive({
  oldPassword: '',
  password: '',
  newPwd: '',
})

const deletingAccount = ref(false)

async function finishAccountDeletion(messageKey) {
  clearCurrentSession({ email: userStore.user.email });
  await ElMessageBox.alert(t(messageKey), t('deleteUser'), {
    confirmButtonText: t('privacySettings.returnToLogin'),
    showClose: false,
    closeOnClickModal: false,
    closeOnPressEscape: false,
    type: 'warning'
  });
  window.location.replace('/login/');
}

const deleteConfirm = async () => {
  if (deletingAccount.value) return;
  try {
    await ElMessageBox.confirm(t('privacySettings.accountDeletionConfirm'), t('deleteUser'), {
      confirmButtonText: t('confirm'), cancelButtonText: t('cancel'), type: 'warning', closeOnClickModal: false
    });
  } catch { return }
  deletingAccount.value = true;
  const releaseLogout = deferForcedLogout();
  try {
    const result = await userDelete();
    const status = result?.deletionStatus;
    await finishAccountDeletion(status === 'cleanup_failed'
      ? 'privacySettings.accountCleanupPending'
      : 'privacySettings.accountDeletionPending');
  } catch (error) {
    const payload = error?.response?.data || error || {};
    if (payload.errorCode === 'account_deletion_cleanup_failed' || payload.data?.deletionStatus === 'cleanup_failed') {
      await finishAccountDeletion('privacySettings.accountCleanupPending');
    } else {
      ElMessage.error(payload.message || t('privacySettings.accountDeletionFailed'));
    }
  } finally {
    releaseLogout();
    deletingAccount.value = false;
  }
}

function submitPwd() {
  if (!form.oldPassword) {
    ElMessage({
      message: t('emptyPwdMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  if (!form.password) {
    ElMessage({
      message: t('emptyPwdMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  if (form.password.length < 6 || form.password.length > 128) {
    ElMessage({
      message: t('pwdLengthMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  if (form.password !== form.newPwd) {
    ElMessage({
      message: t('confirmPwdFailMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  setPwdLoading.value = true
  resetPassword(form.oldPassword, form.password).then(() => {
    ElMessage({
      message: t('saveSuccessMsg'),
      type: 'success',
      plain: true,
    })
    pwdShow.value = false
    setPwdLoading.value = false
    form.oldPassword = ''
    form.password = ''
    form.newPwd = ''
    // The server revokes all sessions after a password change.
    setTimeout(() => window.location.replace('/login/'), 600)
  }).catch(() => {
    setPwdLoading.value = false
  })
}

// First-password flow for accounts created by the OAuth bind flow. The server
// exposes eligibility only while a recent provider sign-in is still valid, so
// the button disappears once that window closes.
const fetchInitialPasswordStatus = async () => {
  try {
    const res = await getInitialPasswordStatus()
    initialPwd.canSet = Boolean(res && res.canSet)
    if (res && Number(res.windowMinutes) > 0) {
      initialPwd.windowMinutes = Number(res.windowMinutes)
    }
    if (initialPwd.canSet && route.query && route.query.action === 'set-password') {
      initialPwdShow.value = true
    }
  } catch (err) {
    console.error('Failed to load initial password status:', err)
  }
}

const submitInitialPwd = () => {
  const password = initialPwdForm.password || ''
  if (password.length < 6) {
    ElMessage({
      message: t('pwdLengthMsg'),
      type: 'error',
      plain: true,
    })
    return
  }
  if (password !== initialPwdForm.confirm) {
    ElMessage({
      message: t('confirmPwdFailMsg'),
      type: 'error',
      plain: true,
    })
    return
  }

  initialPwdLoading.value = true
  setInitialPassword(password).then(() => {
    ElMessage({
      message: t('setInitialPwdSuccess'),
      type: 'success',
      plain: true,
    })
    initialPwdShow.value = false
    initialPwd.canSet = false
    initialPwdLoading.value = false
    initialPwdForm.password = ''
    initialPwdForm.confirm = ''
    // Every session is revoked server-side; sign in with the new credential.
    setTimeout(() => window.location.replace('/login/'), 800)
  }).catch(() => {
    initialPwdLoading.value = false
  })
}
</script>

<style scoped lang="scss">
.box {
  padding: 40px 40px;

  @media (max-width: 767px) {
    padding: 24px 20px;
  }

  .update-pwd {
    display: flex;
    flex-direction: column;
    gap: 15px;
  }

  .initial-pwd-hint {
    margin-top: -8px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--text-muted);
  }

  .initial-pwd-desc {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
    color: var(--text-secondary);
  }

  /* Linked third-party identities */
  .linked-accounts {
    gap: 16px;

    .linked-accounts-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
    }

    .linked-accounts-desc {
      margin-top: 6px;
      font-size: 13px;
      line-height: 1.6;
      color: var(--text-muted);
    }

    .identity-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .identity-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 14px 16px;
      border-radius: 12px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-hover);

      @media (max-width: 767px) {
        flex-direction: column;
        align-items: stretch;
      }
    }

    .identity-main {
      display: flex;
      align-items: center;
      gap: 14px;
      min-width: 0;
    }

    .identity-icon {
      width: 42px;
      height: 42px;
      border-radius: 11px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
    }

    .identity-text {
      min-width: 0;
    }

    .identity-name {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-weight: 600;
      color: var(--text-primary);
    }

    .identity-sub {
      margin-top: 3px;
      font-size: 12.5px;
      color: var(--text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;

      @media (max-width: 767px) {
        white-space: normal;
        overflow: visible;
      }
    }

    .identity-action {
      display: flex;
      align-items: center;
      gap: 8px;

      @media (max-width: 767px) {
        justify-content: flex-end;
      }
    }

    .identity-warning {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(245, 158, 11, 0.08);
      color: #b45309;
      font-size: 12.5px;
      line-height: 1.5;
    }

    .identity-empty {
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 22px;
      color: var(--text-muted);
      font-size: 13px;
    }
  }

  .oauth-reauth-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .oauth-reauth-desc {
    margin: 0;
    font-size: 13px;
    line-height: 1.6;
    color: var(--text-secondary);
  }

  .oauth-reauth-hint {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.6;
    color: var(--text-muted);
  }

  .title {
    font-size: 18px;
    font-weight: bold;
    color: var(--text-primary);
  }

  .container {
    font-size: 14px;
    display: flex;
    flex-direction: column;
    gap: 20px;
    margin-bottom: 30px;
    padding: 24px;
    border-radius: 14px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);

    .item {
      display: grid;
      grid-template-columns: 110px 1fr;
      gap: 80px;
      position: relative;
      align-items: center;

      .user-name {
        display: grid;
        grid-template-columns: auto 1fr;
        span:first-child {
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }
      }

      .edit-name-input {
        position: absolute;
        bottom: -6px;
        .el-input {
          width: min(200px, calc(100vw - 222px));
        }
      }

      .edit-name {
        color: var(--accent-primary);
        padding-left: 10px;
        cursor: pointer;
        font-weight: 500;
      }

      @media (max-width: 767px) {
        gap: 70px;
      }

      div:first-child {
        font-weight: bold;
        color: var(--text-primary);
      }

      div:last-child {
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        color: var(--text-secondary);
      }
    }
  }

  /* Two-Factor Center unified card */
  .two-factor-center {
    gap: 16px;

    /* Hero Banner */
    .two-factor-banner {
      padding: 20px 24px;
      border-radius: 12px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-hover);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 20px;
      transition: all 0.25s ease;

      @media (max-width: 767px) {
        flex-direction: column;
        align-items: flex-start;
        padding: 16px;
        gap: 16px;
      }

      &.is-enabled {
        border-color: rgba(16, 185, 129, 0.3);
        background: rgba(16, 185, 129, 0.05);
      }

      .banner-left {
        display: flex;
        align-items: center;
        gap: 16px;

        .shield-badge {
          width: 46px;
          height: 46px;
          border-radius: 12px;
          background: var(--bg-surface);
          border: 1px solid var(--border-subtle);
          color: var(--text-muted);
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          transition: all 0.25s ease;

          &.active-shield {
            background: rgba(16, 185, 129, 0.12);
            border-color: rgba(16, 185, 129, 0.25);
            color: #10b981;
          }
        }

        .banner-texts {
          display: flex;
          flex-direction: column;
          gap: 4px;

          .banner-status-row {
            display: flex;
            align-items: center;
            gap: 10px;

            .banner-title {
              font-size: 15px;
              font-weight: 700;
              color: var(--text-primary);
            }

            .status-pill {
              font-weight: 600;
              font-size: 11px;
            }
          }

          .banner-desc {
            font-size: 13px;
            color: var(--text-secondary);
            line-height: 1.5;
            max-width: 580px;
          }
        }
      }

      .banner-right {
        flex-shrink: 0;

        @media (max-width: 767px) {
          width: 100%;
          .action-pill-btn {
            width: 100%;
          }
        }

        .action-pill-btn {
          border-radius: 8px;
          padding: 8px 18px;
          font-weight: 600;
        }

        .primary-glow {
          box-shadow: 0 2px 10px rgba(59, 130, 246, 0.2);
        }
      }
    }

    /* Second-steps card */
    .second-steps-card {
      border: 1px solid var(--border-subtle);
      border-radius: 12px;
      background: var(--bg-surface);
      overflow: hidden;

      .card-header {
        padding: 16px 20px;
        border-bottom: 1px solid var(--border-subtle);
        background: var(--bg-hover);

        .sub-title {
          font-size: 14px;
          font-weight: 700;
          color: var(--text-primary);
          margin-bottom: 2px;
        }

        .sub-desc {
          font-size: 12px;
          color: var(--text-secondary);
        }
      }

      .methods-list {
        display: flex;
        flex-direction: column;

        .method-item {
          padding: 18px 20px;
          border-bottom: 1px solid var(--border-subtle);
          display: flex;
          align-items: center;
          gap: 18px;
          transition: background 0.15s ease;

          &:last-child {
            border-bottom: none;
          }

          &:hover {
            background: var(--bg-hover);
          }

          @media (max-width: 767px) {
            flex-direction: column;
            align-items: flex-start;
            gap: 14px;
          }

          .method-icon-box {
            width: 40px;
            height: 40px;
            border-radius: 10px;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;

            &.app-icon-box {
              background: rgba(59, 130, 246, 0.1);
              color: #3b82f6;
            }

            &.backup-icon-box {
              background: rgba(245, 158, 11, 0.1);
              color: #f59e0b;
            }

            &.passkey-icon-box {
              background: rgba(139, 92, 246, 0.1);
              color: #8b5cf6;
            }
          }

          .method-content {
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 4px;

            .method-headline {
              display: flex;
              align-items: center;
              gap: 8px;

              .method-name {
                font-size: 14px;
                font-weight: 600;
                color: var(--text-primary);
              }
            }

            .method-subtext {
              font-size: 12px;
              color: var(--text-secondary);
              line-height: 1.45;
            }
          }

          .method-action {
            flex-shrink: 0;

            &.dual-actions {
              display: flex;
              gap: 10px;
            }

            @media (max-width: 767px) {
              width: 100%;
              display: flex;
              .el-button {
                flex: 1;
              }
            }
          }

          /* Passkey Special Layout */
          &.passkey-section-item {
            flex-direction: column;
            align-items: stretch;
            gap: 14px;

            .method-main-row {
              display: flex;
              align-items: center;
              gap: 18px;

              @media (max-width: 767px) {
                flex-direction: column;
                align-items: flex-start;
                gap: 14px;
              }
            }

            .passkeys-sublist {
              margin-left: 58px;
              display: flex;
              flex-direction: column;
              gap: 6px;
              background: var(--bg-hover);
              padding: 10px 14px;
              border-radius: 8px;
              border: 1px solid var(--border-subtle);

              @media (max-width: 767px) {
                margin-left: 0;
                width: 100%;
              }

              .passkey-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 4px 0;
                border-bottom: 1px solid var(--border-subtle);

                &:last-child {
                  border-bottom: none;
                }

                .passkey-info {
                  display: flex;
                  align-items: center;
                  gap: 10px;

                  .key-icon {
                    color: #8b5cf6;
                  }

                  .passkey-details {
                    display: flex;
                    flex-direction: column;

                    .passkey-name {
                      font-size: 13px;
                      font-weight: 600;
                      color: var(--text-primary);
                    }

                    .passkey-date {
                      font-size: 11px;
                      color: var(--text-muted);
                    }
                  }
                }
              }
            }

            .empty-passkeys-hint {
              margin-left: 58px;
              font-size: 12px;
              color: var(--text-muted);
              font-style: italic;

              @media (max-width: 767px) {
                margin-left: 0;
              }
            }
          }
        }
      }
    }
  }

  /* Account Deletion Section */
  .del-email {
    gap: 14px;

    .del-msg {
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.6;
      max-width: 680px;
    }

    .del-action {
      margin-top: 4px;
    }
  }
}

/* Modals & Dialog Elements */
.dialog-sub-desc {
  font-size: 13px;
  color: var(--regular-text-color, #71717a);
  line-height: 1.5;
  margin-bottom: 16px;
}

.add-passkey-content {
  display: flex;
  flex-direction: column;
  gap: 12px;

  .key-name-field {
    display: flex;
    flex-direction: column;
    gap: 6px;

    .field-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--el-text-color-primary);
    }
  }
}

.setup-steps-wrapper {
  .step-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 16px;

    .step-desc {
      font-size: 13px;
      color: var(--regular-text-color);
      line-height: 1.5;
      text-align: left;
      width: 100%;
    }

    .qr-container {
      padding: 12px;
      background: #ffffff;
      border-radius: 12px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 190px;
      min-width: 190px;

      .totp-qr-image {
        width: 180px;
        height: 180px;
        display: block;
      }

      .qr-loading {
        font-size: 24px;
        color: #4dabff;
      }
    }

    .secret-box {
      width: 100%;
      background: var(--el-fill-color-light);
      padding: 12px 16px;
      border-radius: 8px;
      text-align: left;

      .secret-label {
        font-size: 12px;
        color: var(--regular-text-color);
        display: block;
        margin-bottom: 6px;
      }

      .secret-display {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;

        .secret-code {
          font-family: monospace;
          font-weight: bold;
          font-size: 14px;
          letter-spacing: 1px;
          color: var(--el-color-primary);
          word-break: break-all;
        }
      }
    }

    .verify-input-box {
      width: 100%;
      padding: 20px 0;

      .totp-code-input {
        :deep(input) {
          font-size: 22px;
          letter-spacing: 6px;
          text-align: center;
          font-family: monospace;
          font-weight: bold;
          height: 48px;
        }
      }
    }
  }
}

.backup-codes-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  width: 100%;
  background: var(--el-fill-color-light);
  padding: 14px;
  border-radius: 8px;

  .backup-code-item {
    font-family: monospace;
    font-size: 15px;
    font-weight: bold;
    letter-spacing: 1px;
    padding: 8px 12px;
    background: var(--el-fill-color-blank);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 6px;
    text-align: center;
    color: var(--el-text-color-primary);
  }
}

.backup-actions-toolbar {
  display: flex;
  justify-content: center;
  gap: 12px;
  width: 100%;
  margin: 12px 0;
}

.dialog-footer-actions {
  width: 100%;
  margin-top: 10px;

  &.dual-actions {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    .el-button {
      flex: 1;
    }
  }
}

.w-full {
  width: 100%;
}
</style>
