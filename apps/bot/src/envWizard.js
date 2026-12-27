'use strict';

/**
 * Walks a customer through filling in one bot's env values, one field per message, in the
 * order the owner defined them. A required field with no value is refused; an optional one
 * can be skipped with "skip". This never validates a value's *content* (that's the owner's
 * and the bot's problem) — only that something was sent when the field is required.
 */

/** @param {Array<{key:string,label:string,required:boolean,secret:boolean,helpVideoUrl:string|null}>} fields */
function start(fields) {
  return { fields, index: 0, values: {} };
}

function currentField(wiz) {
  return wiz.fields[wiz.index] || null;
}

function isDone(wiz) {
  return wiz.index >= wiz.fields.length;
}

/** The message to show for the field currently being asked, or null once done. */
function prompt(wiz) {
  const f = currentField(wiz);
  if (!f) return null;
  const optional = f.required ? '' : ' (optional \u2014 send "skip" to leave this blank)';
  const video = f.helpVideoUrl ? `\nHow to get this: ${f.helpVideoUrl}` : '';
  return { text: `Send a value for ${f.label}${optional}.${video}\nSend /cancel to stop.` };
}

/**
 * Handles one text answer for the current field.
 * @returns {{wiz: object, done: boolean}|{wiz: object, error: string}}
 */
function answer(wiz, input) {
  const f = currentField(wiz);
  if (!f) return { wiz, done: true };
  const value = String(input ?? '').trim();
  if (!value || value.toLowerCase() === 'skip') {
    if (f.required) return { wiz, error: `${f.label} is required \u2014 please send a value.` };
    wiz.index += 1;
    return { wiz, done: isDone(wiz) };
  }
  wiz.values[f.key] = value;
  wiz.index += 1;
  return { wiz, done: isDone(wiz) };
}

module.exports = { start, prompt, answer, currentField, isDone };
