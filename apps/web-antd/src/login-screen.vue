<script setup lang="ts">
import type { PublicBranding } from './public-branding';

import { computed, reactive, ref } from 'vue';

import MarketIllustration from './login/market-illustration.vue';
import './login/tokens.css';
import { login, rememberedUsername, session, startSso } from './views/intelligence/session';

const props = defineProps<{
  branding: PublicBranding;
  enterWorkspace: () => Promise<unknown>;
  initialError?: string;
  statusError?: string;
}>();
defineEmits<{ retry: [] }>();
const busy = ref(false);
const error = ref(props.initialError || '');
const showPassword = ref(false);
const form = reactive({
  username: session.setupRequired ? '' : rememberedUsername(),
  displayName: '',
  password: '',
  confirmPassword: '',
  setupCode: '',
});
const setup = computed(() => session.setupRequired);

async function submit() {
  if (busy.value || !session.checked) return;
  error.value = '';
  if (!session.user) {
    if (!form.username.trim()) error.value = '请填写账号';
    else if (!form.password) error.value = '请填写密码';
    else if (setup.value && !form.setupCode.trim()) error.value = '请填写原研究访问码';
    else if (setup.value && !form.displayName.trim()) error.value = '请填写姓名';
    else if (setup.value && (form.password.length < 8 || form.password.length > 128))
      error.value = '管理员密码需要8～128个字符';
    else if (setup.value && form.password !== form.confirmPassword)
      error.value = '两次输入的密码不一致';
    if (error.value) return;
  }
  busy.value = true;
  try {
    if (!session.user)
      await login(
        {
          username: form.username,
          displayName: form.displayName,
          password: form.password,
          setupCode: form.setupCode,
        },
        setup.value,
      );
    form.password = '';
    form.confirmPassword = '';
    form.setupCode = '';
    await props.enterWorkspace();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '登录失败';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <main class="admin-login">
    <section class="admin-login-story" aria-label="跨境选品监控">
      <header class="admin-login-brand">
        <img :src="branding.logo" alt="" width="36" height="36" />
        <strong>{{ branding.appName }}</strong>
      </header>
      <div class="admin-login-intro">
        <p class="admin-login-eyebrow">CROSS-BORDER PRODUCT INTELLIGENCE</p>
        <h2>发现市场机会，<br />让选品有据可循。</h2>
        <p>
          从关键词出发，连接商品、独立站与广告，<br
            class="desktop-break"
          />持续跟踪值得关注的市场信号。
        </p>
      </div>
      <figure
        class="admin-login-visual"
        aria-label="连接商品发现、关键词关联与趋势监控的全球航线插画"
      >
        <MarketIllustration />
      </figure>
      <footer class="admin-login-story-foot">
        <span>关键词研究</span><i aria-hidden="true">/</i><span>多源关联</span
        ><i aria-hidden="true">/</i><span>持续监控</span>
      </footer>
    </section>
    <section class="admin-login-access" aria-labelledby="login-title">
      <div class="admin-login-card">
        <p class="admin-login-welcome">{{ setup ? '开始使用' : '欢迎回来' }}</p>
        <h1 id="login-title">{{ setup ? '创建首位管理员' : '登录选品监控平台' }}</h1>
        <p class="admin-login-description">
          {{ setup ? '验证身份，创建你的管理员账号。' : '登录账号，继续你的市场研究。' }}
        </p>
        <form
          class="admin-login-form"
          novalidate
          :aria-describedby="error || statusError ? 'login-error' : undefined"
          @submit.prevent="submit"
        >
          <label v-if="setup"
            >原研究访问码
            <input
              v-model="form.setupCode"
              type="password"
              name="setupCode"
              autocomplete="off"
              placeholder="仅用于首次创建管理员"
              required
            />
          </label>
          <label
            >账号
            <input
              v-model="form.username"
              name="username"
              autocomplete="username"
              placeholder="输入账号"
              maxlength="64"
              required
            />
          </label>
          <label v-if="setup"
            >姓名
            <input
              v-model="form.displayName"
              name="displayName"
              autocomplete="name"
              placeholder="例如：系统管理员"
              maxlength="100"
              required
            />
          </label>
          <label
            >密码
            <input
              v-model="form.password"
              :type="showPassword ? 'text' : 'password'"
              name="password"
              :autocomplete="setup ? 'new-password' : 'current-password'"
              :placeholder="setup ? '8～128个字符，支持密码管理器' : '输入密码'"
              maxlength="128"
              required
            />
          </label>
          <label v-if="setup"
            >确认密码
            <input
              v-model="form.confirmPassword"
              :type="showPassword ? 'text' : 'password'"
              name="confirmPassword"
              autocomplete="new-password"
              placeholder="再次输入密码"
              required
            />
          </label>
          <div class="admin-login-options">
            <label class="admin-login-reveal"
              ><input v-model="showPassword" type="checkbox" />显示密码</label
            >
            <span v-if="!setup">登录后自动记住账号</span>
          </div>
          <div v-if="error || statusError" id="login-error" class="admin-login-error" role="alert">
            {{ error || statusError }}
          </div>
          <button
            v-if="statusError"
            type="button"
            class="admin-login-retry"
            @click="$emit('retry')"
          >
            重新连接
          </button>
          <button
            type="submit"
            class="admin-login-submit"
            :disabled="busy || !session.checked"
            :aria-busy="busy"
          >
            {{
              busy
                ? '正在进入…'
                : session.user
                  ? '进入工作区'
                  : setup
                    ? '创建管理员并进入'
                    : '登录并进入'
            }}
          </button>
        </form>
        <button
          v-if="session.ssoEnabled && !setup"
          type="button"
          class="admin-login-sso"
          @click="startSso()"
        >
          使用全球电商AI经营平台登录
        </button>
        <div class="admin-login-foot">保持登录30天 · 退出登录后需重新验证</div>
      </div>
      <p class="admin-login-secure">
        <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M10 2L16 4.5V9C16 13 13.5 16 10 18C6.5 16 4 13 4 9V4.5L10 2Z"
            stroke="currentColor"
            stroke-width="1.4"
          />
          <path
            d="M7 9.5L9 11.5L13 7.5"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
          /></svg
        >安全登录，专注每一次选品决策
      </p>
    </section>
  </main>
</template>

<style scoped src="./login/styles.css"></style>
