import { appState, saveSession } from '../state.js';
import { completeFocus, resetSession, startTicking, stopTicking } from '../timer.js';

export function recoverSession() {
  const user = appState.auth.user;
  if (!user) {
    return { status: 'idle', message: 'No user to recover' };
  }

  const session = appState.session;

  if (session.mode === 'idle' || !session.isRunning) {
    // 다른 기기에서 멈추거나 끝냈으면 이 기기의 시계도 세움
    stopTicking();
    return { status: 'idle', message: 'Session was idle or paused' };
  }

  // Corrupted session check
  if (!session.endTime || !session.startedAt) {
    resetSession();
    return { status: 'corrupted', message: 'Session data was corrupted and has been reset' };
  }

  const now = Date.now();

  // If time is still remaining
  if (now < session.endTime) {
    // resumeSession()은 이미 흐르는 중이면 아무것도 하지 않아 새로고침 뒤 시계가 멈춤. 직접 다시 움직임
    session.remainingSeconds = (session.endTime - now) / 1000;
    startTicking();
    
    return { 
      status: session.mode === 'focus' ? 'recovered_focus' : 'recovered_break', 
      session, 
      message: `Recovered ${session.mode} session` 
    };
  }

  // If time has elapsed
  if (now >= session.endTime) {
    if (session.mode === 'focus') {
      // The block finished while the user was away — log it as a recovered completion.
      completeFocus({ completionType: 'recovered_complete', source: 'recovery' });
      
      const lastHistoryId = session.completedHistoryId;
      const historyItem = appState.history.find(h => h.id === lastHistoryId) || null;
      
      return { 
        status: 'completed_while_away', 
        session, 
        historyItem,
        message: 'Focus session completed while away' 
      };
    } else if (session.mode === 'break') {
      resetSession();
      return { 
        status: 'break_finished_while_away', 
        session, 
        message: 'Break session finished while away' 
      };
    }
  }

  return { status: 'idle', message: 'Unknown state' };
}
