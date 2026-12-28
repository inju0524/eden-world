export interface AiSettings {
  /** 是否尝试使用在线模型润色对话/规划神明行动；关闭或不可用时自动回退离线规则。 */
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  timeoutMs: number;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  baseUrl: "https://api.openai.com/v1",
  model: "",
  apiKey: "",
  temperature: 0.7,
  timeoutMs: 12000,
};

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  json?: boolean;
  maxTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export class AiError extends Error {
  code: "not_configured" | "auth" | "not_found" | "rate_limit" | "bad_request" | "network" | "timeout" | "server" | "bad_response";
  constructor(code: AiError["code"], message: string) {
    super(message);
    this.name = "AiError";
    this.code = code;
  }
}

/** 判断设置是否足以真正发起请求（不检查网络，只检查必填项）。 */
export function isAiReady(settings: AiSettings | null | undefined): boolean {
  if (!settings) return false;
  return !!(settings.enabled && settings.baseUrl.trim() && settings.model.trim() && settings.apiKey.trim());
}

/** 规范化 Base URL；兼容用户直接填入完整的 /chat/completions 地址。 */
export function completionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

function extractMessageContent(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const obj = payload as Record<string, unknown>;
  const choices = obj.choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as Record<string, unknown>;
  const message = first?.message as Record<string, unknown> | undefined;
  if (message) {
    const content = message.content;
    if (typeof content === "string") return content;
    if (Array.isArray(content)) {
      // 少数兼容接口把 content 返回为片段数组
      const text = content
        .map((part) => (part && typeof part === "object" && typeof (part as Record<string, unknown>).text === "string" ? ((part as Record<string, unknown>).text as string) : ""))
        .join("");
      return text || null;
    }
  }
  // 兼容旧式 completions 字段
  if (typeof first?.text === "string") return first.text;
  return null;
}

async function doRequest(
  settings: AiSettings,
  messages: ChatMessage[],
  opts: ChatOptions,
  useJsonFormat: boolean,
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timeoutMs = Math.max(2500, opts.timeoutMs ?? settings.timeoutMs ?? 12000);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onExternalAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort();
    else opts.signal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const body: Record<string, unknown> = {
    model: settings.model.trim(),
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    temperature: typeof settings.temperature === "number" ? settings.temperature : 0.7,
  };
  if (opts.maxTokens) body.max_tokens = opts.maxTokens;
  if (useJsonFormat) body.response_format = { type: "json_object" };

  try {
    let res: Response;
    try {
      res = await fetch(completionsUrl(settings.baseUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.apiKey.trim()}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (timedOut) throw new AiError("timeout", `连接超时（${Math.round(timeoutMs / 1000)} 秒内没有回应）。`);
      const msg = err instanceof Error ? err.message : String(err);
      throw new AiError("network", `网络请求失败或接口不允许浏览器跨域访问（CORS）：${msg}`);
    }
    const text = await res.text();
    return { status: res.status, text };
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener("abort", onExternalAbort);
  }
}

/**
 * 向 OpenAI 兼容接口发起一次对话补全。
 * 不打印/不记录 API Key；错误信息使用中文并给出排查方向。
 */
export async function chatCompletion(settings: AiSettings, messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  if (!isAiReady(settings)) {
    throw new AiError("not_configured", "尚未配置可用的 AI 接口（需要启用并填写 Base URL、模型名与 API Key）。");
  }
  let res = await doRequest(settings, messages, opts, !!opts.json);
  // 某些兼容接口不识别 response_format：返回 400 时退回普通模式重试一次
  if (res.status === 400 && opts.json) {
    res = await doRequest(settings, messages, opts, false);
  }
  if (res.status === 401 || res.status === 403) {
    throw new AiError("auth", "API Key 无效或没有访问该模型的权限（401/403）。请检查 Key 与模型名。");
  }
  if (res.status === 404) {
    throw new AiError("not_found", "接口地址或模型不存在（404）。请检查 Base URL（通常以 /v1 结尾）与模型名。");
  }
  if (res.status === 429) {
    throw new AiError("rate_limit", "请求过于频繁或额度不足（429）。稍后再试，或先使用离线规则。");
  }
  if (res.status >= 500) {
    throw new AiError("server", `模型服务暂时不可用（${res.status}）。请稍后再试。`);
  }
  if (res.status === 400) {
    throw new AiError("bad_request", `接口拒绝了请求（400）。请检查模型名或参数。`);
  }
  if (res.status < 200 || res.status >= 300) {
    throw new AiError("bad_response", `接口返回了异常状态码 ${res.status}。`);
  }
  let json: unknown;
  try {
    json = JSON.parse(res.text);
  } catch {
    throw new AiError("bad_response", "接口返回的不是合法 JSON，可能 Base URL 指向了网页而不是 API。");
  }
  if (json && typeof json === "object" && (json as Record<string, unknown>).error) {
    const errObj = (json as Record<string, unknown>).error as Record<string, unknown>;
    const msg = typeof errObj.message === "string" ? errObj.message : "接口返回了错误。";
    throw new AiError("bad_response", `模型接口错误：${msg.slice(0, 160)}`);
  }
  const content = extractMessageContent(json);
  if (content === null) {
    throw new AiError("bad_response", "接口响应中没有可用的回复内容。");
  }
  return content;
}

/** 从模型返回中尽力提取 JSON 对象（容忍 ```json 包裹或前后解释性文字）。 */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim();
  if (!text) return null;
  const attempt = (s: string): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(s);
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const direct = attempt(text);
  if (direct) return direct;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    const inner = attempt(fenced[1].trim());
    if (inner) return inner;
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    const inner = attempt(text.slice(start, end + 1));
    if (inner) return inner;
  }
  return null;
}

/** 过滤出戏的现代/元词汇（AI、系统、提示词等）。返回 null 表示不通过。 */
export function findMetaLeak(text: string): boolean {
  const forbidden =
    /(\bAI\b|人工智能|大模型|语言模型|模型|系统提示|提示词|后台|星界终端|代码|数值|数据|算法|数据库|服务器|prompt|token|LLM|JSON|OpenAI|GPT|DeepSeek|Kimi|Claude)/i;
  return forbidden.test(text);
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  ms: number;
}

/** 设置面板“测试连接”使用：发送一条极短请求，返回结果与耗时。 */
export async function testConnection(settings: AiSettings): Promise<ConnectionTestResult> {
  const start = performance.now();
  try {
    if (!settings.baseUrl.trim() || !settings.model.trim() || !settings.apiKey.trim()) {
      return { ok: false, message: "请先填写 Base URL、模型名和 API Key。", ms: 0 };
    }
    const content = await chatCompletion(
      { ...settings, enabled: true, timeoutMs: Math.min(settings.timeoutMs || 10000, 10000) },
      [
        { role: "system", content: "你是一个连通性测试助手，只回复两个字：收到。" },
        { role: "user", content: "ping" },
      ],
      { maxTokens: 16, timeoutMs: 10000 },
    );
    const ms = Math.round(performance.now() - start);
    return { ok: true, message: `连接成功（${ms}ms）：${content.trim().slice(0, 24) || "已收到回应"}`, ms };
  } catch (err) {
    const ms = Math.round(performance.now() - start);
    if (err instanceof AiError) return { ok: false, message: err.message, ms };
    return { ok: false, message: `连接失败：${err instanceof Error ? err.message : String(err)}`, ms };
  }
}