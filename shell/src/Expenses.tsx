import { useCallback, useContext, useEffect, useState } from 'react';
import { FileSourceContext } from './ChatFiles.tsx';
import { fill, lang, t } from './i18n.ts';
import { changeList, newId, readList } from './shared-store.ts';
import { CATEGORIES, CATEGORY_ICON, cleanExpenses, formatMoney, localDay, parseAmount, shiftMonth, summarize } from './trackers.ts';
import type { Expense } from './trackers.ts';

export const EXPENSES_PATH = 'faro/expenses.json';
const CURRENCY_KEY = 'faro.currency';
const CURRENCIES = ['USD', 'EUR', 'MXN', 'COP', 'ARS', 'CLP', 'PEN', 'DOP', 'GBP', 'CAD'];

const savedCurrency = () => {
  try {
    return localStorage.getItem(CURRENCY_KEY) || 'USD';
  } catch {
    return 'USD';
  }
};

const monthName = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  const text = new Date(y!, m! - 1, 1).toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const dayName = (day: string) => {
  if (day === localDay()) return t.tasksToday;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'short' });
};

/**
 * What the owner spends, kept with the agent: add an expense in two taps (or just
 * tell the agent), see the month at a glance and by category.
 */
export function Expenses({ agent, onAsk }: { agent: string; onAsk: (prompt: string) => void }) {
  const source = useContext(FileSourceContext);
  const [items, setItems] = useState<Expense[] | null>(null);
  const [month, setMonth] = useState(localDay().slice(0, 7));
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(localDay());
  const [currency, setCurrency] = useState(savedCurrency);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const key = () => source?.sessionKey() ?? 'main';
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'error');

  const load = useCallback(() => {
    if (!source) return;
    setError('');
    readList<Expense>(source.request, key(), EXPENSES_PATH).then((r) => setItems(cleanExpenses(r.items)), fail);
  }, [source]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);

  const change = (fn: (list: Expense[]) => Expense[]) => {
    if (!source) return Promise.resolve();
    setError('');
    return changeList<Expense>(source.request, key(), EXPENSES_PATH, fn).then((next) => setItems(cleanExpenses(next)), fail);
  };

  const value = parseAmount(amount);
  const add = () => {
    if (!value || busy) return;
    const expense: Expense = { id: newId(), amount: value, currency, category: category || 'other', note: note.trim().slice(0, 120) || undefined, date: date || localDay(), createdAt: Date.now() };
    setBusy(true);
    try {
      localStorage.setItem(CURRENCY_KEY, currency);
    } catch {
      /* private mode */
    }
    void change((list) => [...list, expense]).then(() => {
      setBusy(false);
      setAmount('');
      setNote('');
      setCategory('');
      setMonth(expense.date.slice(0, 7));
    });
  };
  const remove = (expense: Expense) =>
    confirm(fill(t.expensesRemoveConfirm, { what: `${formatMoney(expense.amount, expense.currency, lang)} · ${expense.note || t.expensesCategories[expense.category as keyof typeof t.expensesCategories] || ''}` })) &&
    void change((list) => list.filter((e) => e.id !== expense.id));

  const summary = summarize(items ?? [], month);
  const main = summary.totals[0];
  const inMonth = (items ?? []).filter((e) => e.date.startsWith(month)).sort((a, b) => (b.date === a.date ? (b.createdAt ?? 0) - (a.createdAt ?? 0) : b.date.localeCompare(a.date)));
  const days = [...new Set(inMonth.map((e) => e.date))];
  const isCurrent = month === localDay().slice(0, 7);

  return (
    <div className="track">
      {error && <p className="conv-error">{error}</p>}

      <form
        className="track-card track-add"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <h3>{t.expensesAdd}</h3>
        <div className="track-amount">
          <input
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            aria-label={t.expensesAmount}
            maxLength={14}
          />
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label={t.expensesCurrency}>
            {[...new Set([currency, ...CURRENCIES])].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="track-chips" role="radiogroup" aria-label={t.expensesCategory}>
          {CATEGORIES.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={category === c} className={category === c ? 'on' : ''} onClick={() => setCategory(category === c ? '' : c)}>
              <span aria-hidden="true">{CATEGORY_ICON[c]}</span>
              {t.expensesCategories[c]}
            </button>
          ))}
        </div>
        <div className="track-row">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t.expensesNote} aria-label={t.expensesNote} maxLength={120} />
          <input type="date" value={date} max={localDay()} onChange={(e) => setDate(e.target.value)} aria-label={t.expensesDate} />
        </div>
        <button type="submit" className="track-big" disabled={!value || busy}>
          {value ? fill(t.expensesSave, { amount: formatMoney(value, currency, lang) }) : t.expensesSaveEmpty}
        </button>
        <p className="muted small">{fill(t.expensesVoiceHint, { agent })}</p>
      </form>

      <div className="track-month">
        <button type="button" onClick={() => setMonth(shiftMonth(month, -1))} aria-label={t.expensesPrevMonth}>
          ‹
        </button>
        <strong>{monthName(month)}</strong>
        <button type="button" onClick={() => setMonth(shiftMonth(month, 1))} disabled={isCurrent} aria-label={t.expensesNextMonth}>
          ›
        </button>
      </div>

      {items === null && !error && <p className="muted">{t.loading}</p>}
      {items !== null && (
        <div className="track-card">
          <p className="track-total">{main ? formatMoney(main.amount, main.currency, lang) : formatMoney(0, currency, lang)}</p>
          <p className="muted small">
            {[fill(summary.count === 1 ? t.expensesCountOne : t.expensesCount, { n: summary.count }), ...summary.totals.slice(1).map((x) => formatMoney(x.amount, x.currency, lang))].join(' · ')}
          </p>
          {summary.byCategory.length > 0 && main && (
            <ul className="track-bars">
              {summary.byCategory.map((c) => (
                <li key={c.category}>
                  <span className="track-bar-label">
                    <span aria-hidden="true">{CATEGORY_ICON[c.category]}</span> {t.expensesCategories[c.category as keyof typeof t.expensesCategories]}
                  </span>
                  <span className="track-bar">
                    <span style={{ width: `${Math.max(4, (c.amount / main.amount) * 100)}%` }} />
                  </span>
                  <span className="track-bar-value">{formatMoney(c.amount, main.currency, lang)}</span>
                </li>
              ))}
            </ul>
          )}
          {summary.count > 0 && (
            <button type="button" className="plan-ask" onClick={() => onAsk(fill(t.expensesAsk, { month: monthName(month) }))}>
              {fill(t.expensesAskButton, { agent })}
            </button>
          )}
        </div>
      )}

      {items !== null && inMonth.length === 0 && <p className="muted">{t.expensesNone}</p>}
      {days.map((day) => (
        <section key={day} className="track-day">
          <h4>{dayName(day)}</h4>
          <ul className="plan-list">
            {inMonth
              .filter((e) => e.date === day)
              .map((e) => (
                <li key={e.id}>
                  <span className="track-icon" aria-hidden="true">
                    {CATEGORY_ICON[e.category]}
                  </span>
                  <div className="plan-text">
                    <strong>{e.note || t.expensesCategories[e.category as keyof typeof t.expensesCategories]}</strong>
                    {e.note && <span className="muted small">{t.expensesCategories[e.category as keyof typeof t.expensesCategories]}</span>}
                  </div>
                  <strong className="track-money">{formatMoney(e.amount, e.currency, lang)}</strong>
                  <button type="button" className="plan-more" onClick={() => remove(e)} aria-label={t.remove}>
                    ×
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
