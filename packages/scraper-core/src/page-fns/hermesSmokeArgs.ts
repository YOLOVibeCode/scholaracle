import { AERIES_SELECTORS_V1 } from '../selectors/aeriesV1';
import { SKYWARD_SELECTORS_V1 } from '../selectors/skywardV1';
import { SIGN_IN_TABLES } from '../login/signInTables';

/** Minimal arguments for Hermes VM smoke runs (empty portal page; no network). */
export function smokeArgsForPageFn(id: string): unknown {
  if (id === 'common.captureSkeleton') {
    return { step: 'hermes.smoke', redact: ['Test Student'] };
  }
  if (id.startsWith('common.')) {
    return [];
  }
  if (id === 'login.describeSignInPage') {
    return SIGN_IN_TABLES.aeries;
  }
  if (id === 'login.fillSignInPage') {
    return {
      table: SIGN_IN_TABLES.aeries,
      username: 'user@example.invalid',
      password: 'pw',
      expectedOrigin: 'https://demo.aeries.example',
      allowInsecure: true,
    };
  }
  if (id === 'login.startCanvasSessionFromToken') {
    return { token: 'tok', expectedOrigin: 'https://canvas.example.test' };
  }
  if (id === 'canvas.extractCanvasUser') {
    return ['#meta'];
  }
  if (id === 'canvas.fetchCanvasCourses') {
    return [''];
  }
  if (id === 'canvas.fetchCanvasPlannerItems') {
    return {};
  }
  if (id === 'canvas.fetchCanvasObserveeUserIds' || id === 'canvas.fetchCanvasObservees') {
    return [];
  }
  if (id === 'canvas.fetchCanvasCoursesForUser') {
    return ['1'];
  }
  if (id === 'canvas.fetchCanvasAnnouncements') {
    return [['1']];
  }
  if (id === 'canvas.fetchFileAsBase64') {
    return ['https://example.com/file'];
  }
  if (id.startsWith('canvas.fetch')) {
    return ['1'];
  }
  if (id.startsWith('canvas.extract')) {
    return [];
  }
  if (id === 'skyward.extractSkywardCourseAssignments') {
    return { selectors: SKYWARD_SELECTORS_V1, courseName: '', coursePeriod: '' };
  }
  if (id === 'skyward.clickSkywardNavLink') {
    return { selectors: SKYWARD_SELECTORS_V1, text: 'Grades' };
  }
  if (id === 'skyward.openSkywardGradeInfo') {
    return { selectors: SKYWARD_SELECTORS_V1, cni: '1', periods: ['1'] };
  }
  if (id === 'skyward.isSkywardGradeInfoReady') {
    return { selectors: SKYWARD_SELECTORS_V1, cni: '1', courseName: '', coursePeriod: '' };
  }
  if (id.startsWith('skyward.')) {
    return SKYWARD_SELECTORS_V1;
  }
  if (id === 'aeries.selectAeriesCourseOption') {
    return { selectors: AERIES_SELECTORS_V1, value: '0' };
  }
  if (id === 'aeries.switchAeriesStudentByName') {
    return { selectors: AERIES_SELECTORS_V1, name: 'Test Student' };
  }
  if (id.startsWith('aeries.')) {
    return AERIES_SELECTORS_V1;
  }
  if (id === 'assets.fetchAssetInWebView' || id === 'assets.fetchPageInWebView') {
    return ['https://example.com/asset', 4096, 1000];
  }
  if (
    id === 'parentsquare.extractParentSquareStudentList' ||
    id === 'parentsquare.extractParentSquareStudentDashboard'
  ) {
    return [];
  }
  if (id === 'parentsquare.extractParentSquareFeedPage') {
    return { schoolId: '1', page: 1 };
  }
  if (id === 'parentsquare.extractParentSquareStudentAppContext') {
    return { studentPsId: '1' };
  }
  if (id === 'parentsquare.extractParentSquareSchoolMessages') {
    return { schoolId: '1', viewedUserId: '1' };
  }
  if (id.startsWith('parentsquare.')) {
    return { schoolId: '1' };
  }
  throw new Error(`No Hermes smoke args configured for page function "${id}"`);
}
