import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createApp, triage } from "../server.mjs";
import { toView } from "../triage-view.mjs";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
const INVALID_INPUT = { status: "invalid_input" };

let baseUrl;
let server;

before(async () => {
  server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function post(body) {
  const reply = await fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  return { status: reply.status, body: await reply.json() };
}

const send = (text) => post(JSON.stringify({ text }));

describe("POST /api/triage: корректный ввод", () => {
  const cases = [
    ["Когда будет доставка?", "delivery"],
    ["Какая цена у тарифа?", "pricing"],
    ["Здравствуйте", "other"],
  ];
  for (const [text, topic] of cases) {
    test(`тема ${topic}`, async () => {
      const { status, body } = await send(text);
      assert.equal(status, 200);
      assert.deepEqual(body, {
        status: "ready",
        topic,
        draft: "Спасибо за обращение. Уточним детали заявки.",
      });
    });
  }
});

describe("POST /api/triage: некорректный ввод", () => {
  const cases = {
    "пустая строка": JSON.stringify({ text: "" }),
    "только пробелы": JSON.stringify({ text: " \n\t " }),
    "поля text нет": JSON.stringify({}),
    "text не строка": JSON.stringify({ text: 42 }),
    "text равен null": JSON.stringify({ text: null }),
    "тело не объект": JSON.stringify(null),
    "битый JSON": "{text:",
    "пустое тело": "",
  };
  for (const [name, body] of Object.entries(cases)) {
    test(name, async () => {
      const reply = await post(body);
      assert.equal(reply.status, 400);
      assert.deepEqual(reply.body, INVALID_INPUT);
    });
  }
});

describe("POST /api/triage: сбой модели", () => {
  for (const marker of ["[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
    test(`${marker} уходит в ручной разбор`, async () => {
      const { status, body } = await send(`Вопрос про доставку ${marker}`);
      assert.equal(status, 200);
      assert.deepEqual(body, MANUAL_REVIEW);
    });
  }

  test("[timeout] уходит в ручной разбор раньше, чем ответит модель", async () => {
    const started = performance.now();
    const { status, body } = await send("Вопрос про цену [timeout]");
    const elapsed = performance.now() - started;
    assert.equal(status, 200);
    assert.deepEqual(body, MANUAL_REVIEW);
    assert.ok(elapsed >= 280, `ответ пришёл слишком рано: ${elapsed} мс`);
    assert.ok(elapsed < 900, `ответ ждал модель: ${elapsed} мс`); // имитатор отвечает через 1200 мс
  });
});

describe("triage: модель, которая ведёт себя не по правилам", () => {
  test("таймаут срабатывает, даже если модель игнорирует signal", async () => {
    const stubborn = () => new Promise((resolve) => setTimeout(resolve, 200, '{"topic":"other","draft":"x"}'));
    assert.deepEqual(await triage("текст", { classify: stubborn, timeoutMs: 20 }), MANUAL_REVIEW);
  });

  const badAnswers = {
    "не строка": { topic: "other", draft: "x" },
    "JSON null": "null",
    "JSON массив": "[]",
    "черновик не строка": '{"topic":"other","draft":5}',
    "нет черновика": '{"topic":"other"}',
  };
  for (const [name, answer] of Object.entries(badAnswers)) {
    test(`ответ «${name}» уходит в ручной разбор`, async () => {
      assert.deepEqual(await triage("текст", { classify: async () => answer }), MANUAL_REVIEW);
    });
  }

  test("лишние поля модели не попадают в ответ", async () => {
    const classify = async () => '{"topic":"other","draft":" Ответ ","status":"hacked","extra":1}';
    assert.deepEqual(await triage("текст", { classify }), { status: "ready", topic: "other", draft: "Ответ" });
  });
});

describe("страница: что видит менеджер", () => {
  test("при успехе показывает тему и черновик", () => {
    const view = toView({ status: "ready", topic: "delivery", draft: "Ответ клиенту" });
    assert.equal(view.kind, "ready");
    assert.equal(view.topic, "Доставка");
    assert.equal(view.draft, "Ответ клиенту");
  });

  const failures = {
    "manual_review": MANUAL_REVIEW,
    "ответ 500": { status: "server_error" },
    "нет ответа сервера": null,
    "ready с неизвестной темой": { status: "ready", topic: "refund", draft: "Ответ" },
    "ready с пустым черновиком": { status: "ready", topic: "other", draft: " " },
  };
  for (const [name, payload] of Object.entries(failures)) {
    test(`${name}: сообщение о ручном разборе и пустой черновик`, () => {
      const view = toView(payload);
      assert.notEqual(view.kind, "ready");
      assert.match(view.message, /вручную/);
      assert.equal(view.topic, "");
      assert.equal(view.draft, "");
    });
  }
});
