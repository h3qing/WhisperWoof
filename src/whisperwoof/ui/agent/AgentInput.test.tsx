import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../../../stores/settingsStore', () => ({
  useSettingsStore: (pick: (s: { agentKey: string }) => unknown) => pick({ agentKey: 'Fn' }),
}));

import { AgentInput } from '../../../components/agent/AgentInput';

const render = (agentState: 'idle' | 'listening') =>
  renderToStaticMarkup(createElement(AgentInput, { agentState, partialTranscript: '' }));

describe('AgentInput', () => {
  // The agent window sits hidden from launch but its page counts as visible, so
  // an endless idle animation used 6-7% of a core all day.
  it('has no animation while idle', () => {
    expect(render('idle')).not.toContain('animation');
  });

  it('still moves while listening', () => {
    expect(render('listening')).toContain('waveform-bar');
  });
});
