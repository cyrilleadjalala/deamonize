/**
 * Signing in changes nothing in the application: a tool whose only write is its sign-in is `read`. The rule is narrow,
 * and every case it is not sure of stays a write.
 */
import { describe, expect, it } from 'vitest';
import { isSignInStep, toolRiskOf, writeStepsOf } from '../../src/studio/model.js';
import type { Workflow, WorkflowStep } from '../../src/types.js';

const user: WorkflowStep = { actionType: 'type', selectors: ['#user'], value: 'frontdesk', label: 'Type user name', risk: 'read' } as WorkflowStep;
const password = (selector = '#password', secretRef = 'PASSWORD'): WorkflowStep =>
  ({ actionType: 'type', selectors: [selector], secretRef, label: 'Type password', risk: 'read' }) as WorkflowStep;
const click = (name: string, risk: 'read' | 'write' | 'delete' = 'write'): WorkflowStep =>
  ({ actionType: 'click', selectors: ['button'], label: `Click ${name}`, anchor: { role: 'button', name }, risk }) as WorkflowStep;
const enter = (selector: string): WorkflowStep => ({ actionType: 'keypress', selectors: [selector], value: 'Enter', label: 'Press Enter', risk: 'write' }) as WorkflowStep;
const flow = (...steps: WorkflowStep[]): Workflow => ({ id: 'a', name: 'A', steps, variables: [] }) as unknown as Workflow;

describe('the sign-in step', () => {
  it.each(['Sign in', 'Log in', 'Login', 'Signin', 'Se connecter', 'Connexion', "S'identifier"])('"%s" after a user name and a password is not a write', (name) => {
    const workflow = flow(user, password(), click(name), click('Search', 'read'));
    expect(isSignInStep(workflow.steps, 2)).toBe(true);
    expect(toolRiskOf(workflow)).toBe('read');
    expect(writeStepsOf(workflow)).toEqual({ writeSteps: [], writeSummary: 'none' });
  });

  it('Enter in the password field signs in too', () => {
    expect(toolRiskOf(flow(user, password(), enter('#password')))).toBe('read');
  });

  it('keeps the writes that follow it', () => {
    const workflow = flow(user, password(), click('Sign in'), click('Book appointment'), click('Delete', 'delete'));
    expect(toolRiskOf(workflow)).toBe('delete');
    expect(writeStepsOf(workflow).writeSteps.map((w) => [w.index, w.kind])).toEqual([[3, 'action'], [4, 'action']]);
  });

  it.each([
    ['another name', flow(user, password(), click('Continue'))],
    ['a registration', flow(user, password(), click('Sign up'))],
    ['connecting an account', flow(user, password(), click('Connect account'))],
    ['a change of password', flow(user, password('#old'), password('#new', 'NEW_PASSWORD'), click('Sign in'))],
    ['no user name', flow(password(), click('Sign in'))],
    ['no password', flow(user, click('Sign in'))],
    ['a code alone', flow(user, password('#otp', 'OTP'), click('Sign in'))],
    ['a write before it', flow(click('Save'), user, password(), click('Sign in'))],
    ['a deleting step', flow(user, password(), click('Sign in', 'delete'))],
    ['Enter in another field', flow(user, password(), enter('#note'))],
  ])('stays a write with %s', (_name, workflow) => {
    expect(toolRiskOf(workflow)).not.toBe('read');
    expect(writeStepsOf(workflow).writeSteps.length).toBeGreaterThan(0);
  });
});
