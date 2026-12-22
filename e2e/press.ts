import { test, type Locator } from "@playwright/test";

/**
 * Presses a control the way the device of the project does: a tap on a touch
 * screen (the phone project), a click with the mouse elsewhere.
 *
 * On the phone project, a mouse click is a press and a release that WebKit
 * hit-tests one after the other. When the page has just scrolled (a reload,
 * the focus coming back to a row, a field taking the focus), the press can be
 * hit-tested at the scroll position the page had just before, land on another
 * element than the release, and the browser then sends the click to neither:
 * the control does nothing. A tap is one touch, hit-tested once, like a finger
 * on the iPhones of the household (#113).
 */
export function press(locator: Locator): Promise<void> {
  return test.info().project.use.hasTouch ? locator.tap() : locator.click();
}
