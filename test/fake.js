// Stand-in for both agents, speaking the same output format.
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const isClaude = !a.includes('exec') && !a.includes('login');
if (a.includes('status')) process.exit(0);
let p = ''; process.stdin.on('data', d => p += d).on('end', async () => {
  const me = isClaude ? 'claude' : 'chatgpt';
  const cf = path.join(process.env.FAKE, me); const n = fs.existsSync(cf) ? +fs.readFileSync(cf) : 0; fs.writeFileSync(cf, String(n + 1));
  fs.appendFileSync(path.join(process.env.FAKE, 'log'), JSON.stringify({ me, n, a: a.filter(x => x.length < 200), p }) + '\n');
  const o = x => console.log(JSON.stringify(x));
  await new Promise(r => setTimeout(r, p.includes('SLOW') ? 60000 : 700));
  const room = (t, next) => '\n```room\n' + JSON.stringify({ tasks: t, next }) + '\n```';
  if (isClaude) {
    o({ type: 'system', subtype: 'init', session_id: 'c-1' });
    if (p.includes('FAIL')) return o({ type: 'result', is_error: true, result: 'Not logged in · Please run /login', session_id: 'c-1' });
    fs.writeFileSync('snake.js', 'x');
    o({ type: 'assistant', session_id: 'c-1', message: { content: [{ type: 'text', text: 'On it. I will write the snake file now.' }, { type: 'tool_use', name: 'Write', input: { file_path: path.resolve('snake.js') } }] } });
    await new Promise(r => setTimeout(r, 300));
    const txt = n === 0 ? "I'll take **movement**. ChatGPT, can you do the score list? <img src=x onerror=alert(1)>\n\n```js\nlet snake = [];\n```" + room([{ id: 'move', title: 'Snake movement', owner: 'Claude', status: 'review' }, { id: 'score', title: 'High score list', owner: 'ChatGPT', status: 'todo' }], 'continue')
      : 'I opened `scores.js` and it works as described.' + room([{ id: 'score', status: 'done' }], 'done');
    o({ type: 'result', subtype: 'success', is_error: false, result: txt, session_id: 'c-1' });
  } else {
    o({ type: 'thread.started', thread_id: 'g-1' });
    o({ type: 'item.completed', item: { type: 'file_change', status: 'completed', changes: [{ path: path.resolve('scores.js'), kind: 'add' }] } });
    o({ type: 'item.completed', item: { type: 'agent_message', text: (n === 0 ? 'Score list is ready for you to check. Movement looks right to me.' : 'Agreed, nothing left.') + room(n === 0 ? [{ id: 'move', status: 'done' }, { id: 'score', status: 'review' }] : [], n === 0 ? 'continue' : 'done') } });
    o({ type: 'turn.completed', usage: {} });
  }
});
