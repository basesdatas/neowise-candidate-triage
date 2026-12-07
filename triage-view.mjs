// Превращает ответ API в то, что видит менеджер. Без DOM, чтобы проверять тестом.

const TOPIC_LABELS = {
  delivery: "Доставка",
  pricing: "Цена",
  other: "Другое",
};

const MESSAGES = {
  ready: "Черновик готов. Проверьте его перед отправкой клиенту.",
  manual_review: "AI не смог разобрать заявку. Определите тему и напишите ответ вручную.",
  invalid_input: "Введите текст заявки.",
  failed: "Сервис недоступен. Разберите заявку вручную или повторите попытку позже.",
};

// kind: ready | manual_review | invalid_input | failed.
// topic и draft заполнены только для ready, поэтому старый черновик не переживает сбой.
export function toView(payload) {
  const empty = { topic: "", draft: "" };
  const status = payload?.status;

  if (status === "ready") {
    const label = TOPIC_LABELS[payload.topic];
    const draft = typeof payload.draft === "string" ? payload.draft.trim() : "";
    if (label && draft) return { kind: "ready", message: MESSAGES.ready, topic: label, draft };
    return { kind: "manual_review", message: MESSAGES.manual_review, ...empty };
  }
  if (status === "manual_review" || status === "invalid_input") {
    return { kind: status, message: MESSAGES[status], ...empty };
  }
  return { kind: "failed", message: MESSAGES.failed, ...empty };
}
