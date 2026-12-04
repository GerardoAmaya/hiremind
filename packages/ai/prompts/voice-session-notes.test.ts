import { describe, expect, it } from 'vitest';
import {
  END_INTERVIEW_TOOL,
  endInterviewToolDescription,
  voiceEngineSwitchNote,
  voiceKickoffNote,
  voiceWrapUpNote,
} from './voice-session-notes.js';
import { promptRef } from './types.js';

describe('voice session notes', () => {
  it('are versioned', () => {
    expect(promptRef(voiceWrapUpNote)).toBe('voice-wrap-up-note@1');
    expect(promptRef(voiceKickoffNote)).toBe('voice-kickoff-note@1');
  });

  it('kickoff differs for a resumed session and names the language', () => {
    const fresh = voiceKickoffNote.render({ language: 'es', resumed: false });
    const resumed = voiceKickoffNote.render({ language: 'es', resumed: true });
    expect(fresh).not.toBe(resumed);
    expect(resumed).toContain('reconnected');
    expect(fresh).toContain('Spanish');
  });

  it('wrap-up note asks to call the end tool', () => {
    const note = voiceWrapUpNote.render({ language: 'en', secondsLeft: 90 });
    expect(note).toContain('90 seconds');
    expect(note).toContain(END_INTERVIEW_TOOL);
    expect(endInterviewToolDescription.render({})).toContain('goodbye');
  });

  it('engine switch note is versioned and asks to resume without repeating', () => {
    expect(promptRef(voiceEngineSwitchNote)).toBe('voice-engine-switch-note@1');
    const note = voiceEngineSwitchNote.render({ language: 'es' });
    expect(note).toContain('Spanish');
    expect(note).toContain('Do not repeat');
  });
});
