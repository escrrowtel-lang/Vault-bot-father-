'use strict';

const { REPO_URL, ENV_KEY } = require('./repos');

// Step-by-step owner form for adding a bot. One question per message, buttons for yes/no choices.
const STEPS = ['name', 'description', 'url', 'env_key', 'env_label', 'env_required', 'env_secret', 'env_more', 'confirm'];

function start() {
  return { step: 'name', data: { envFields: [] }, field: null };
}

function prompt(step) {
  switch (step) {
    case 'name':
      return { text: 'Step 1 of 4. Send the bot name (2 to 60 characters).' };
    case 'description':
      return { text: 'Step 2. Send a description for customers (5 to 2000 characters). Use as much detail as you like.' };
    case 'url':
      return { text: 'Step 3. Send the GitHub repository URL: https://github.com/owner/repo' };
    case 'env_key':
      return {
        text: 'Step 4. Send the environment variable name, for example BOT_TOKEN. Use capital letters, digits and underscores. Send "none" if the bot needs no variables.',
      };
    case 'env_label':
      return { text: 'Send the label customers will see. Send "-" to use the variable name.' };
    case 'env_required':
      return {
        text: 'Is this variable required?',
        buttons: [[{ text: 'Required', callback_data: 'wiz:req:1', style: 'primary' }, { text: 'Optional', callback_data: 'wiz:req:0' }]],
      };
    case 'env_secret':
      return {
        text: 'Is this a secret (hidden from admin screens after saving)?',
        buttons: [[{ text: 'Secret', callback_data: 'wiz:sec:1', style: 'primary' }, { text: 'Not secret', callback_data: 'wiz:sec:0' }]],
      };
    case 'env_more':
      return {
        text: 'Add another variable?',
        buttons: [[{ text: 'Add another', callback_data: 'wiz:more:add', style: 'primary' }, { text: 'Done', callback_data: 'wiz:more:done', style: 'success' }]],
      };
    case 'confirm':
      return {
        text: 'Ready to save. The bot stays hidden until you show it to customers.',
        buttons: [[{ text: 'Save', callback_data: 'wiz:save', style: 'success' }, { text: 'Cancel', callback_data: 'wiz:cancel', style: 'danger' }]],
      };
    default:
      return { text: '' };
  }
}

/** Handles one text answer. Returns { wiz, reply, buttons?, error?, done? }. */
function textStep(wiz, input) {
  const value = String(input || '').trim();
  const fail = (msg) => ({ wiz, error: msg, ...prompt(wiz.step) });
  switch (wiz.step) {
    case 'name':
      if (value.length < 2 || value.length > 60) return fail('Name must be 2 to 60 characters.');
      wiz.data.name = value;
      wiz.step = 'description';
      return prompt('description');
    case 'description':
      if (value.length < 5 || value.length > 2000) return fail('Description must be 5 to 2000 characters.');
      wiz.data.description = value;
      wiz.step = 'url';
      return prompt('url');
    case 'url':
      if (!REPO_URL.test(value)) return fail('Use a GitHub repository URL: https://github.com/owner/repo');
      wiz.data.repositoryUrl = value;
      wiz.step = 'env_key';
      return prompt('env_key');
    case 'env_key':
      if (value.toLowerCase() === 'none') {
        wiz.step = 'confirm';
        return prompt('confirm');
      }
      if (!ENV_KEY.test(value)) return fail('Use capital letters, digits and underscores, starting with a letter.');
      wiz.field = { key: value };
      wiz.step = 'env_label';
      return prompt('env_label');
    case 'env_label':
      wiz.field.label = value === '-' || value === '' ? wiz.field.key : value.slice(0, 80);
      wiz.step = 'env_required';
      return prompt('env_required');
    default:
      return fail('Please use the buttons above.');
  }
}

/** Handles one button press. Returns { wiz, reply, buttons?, action? } where action is 'save' or 'cancel'. */
function chooseStep(wiz, action) {
  // action examples: "req:1", "sec:0", "more:add", "save", "cancel"
  const valid = {
    env_required: ['req:1', 'req:0'],
    env_secret: ['sec:1', 'sec:0'],
    env_more: ['more:add', 'more:done'],
    confirm: ['save', 'cancel'],
  };
  if (!valid[wiz.step] || !valid[wiz.step].includes(action)) {
    return { error: 'That button does not apply here.', ...prompt(wiz.step) };
  }
  switch (action) {
    case 'req:1':
    case 'req:0':
      wiz.field.required = action === 'req:1';
      wiz.step = 'env_secret';
      return prompt('env_secret');
    case 'sec:1':
    case 'sec:0':
      wiz.field.secret = action === 'sec:1';
      wiz.data.envFields.push({ ...wiz.field });
      wiz.field = null;
      wiz.step = 'env_more';
      return prompt('env_more');
    case 'more:add':
      wiz.step = 'env_key';
      return prompt('env_key');
    case 'more:done':
      wiz.step = 'confirm';
      return prompt('confirm');
    case 'save':
      return { action: 'save' };
    case 'cancel':
      return { action: 'cancel' };
    default:
      return prompt(wiz.step);
  }
}

// Always return the (mutated) wizard state with the reply, so the caller can keep it.
function text(wiz, input) {
  return { wiz, ...textStep(wiz, input) };
}

function choose(wiz, value) {
  return { wiz, ...chooseStep(wiz, value) };
}

module.exports = { start, text, choose, prompt, STEPS };
