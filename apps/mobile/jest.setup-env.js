/* eslint-env jest */
// Waiting for a screen takes longer than the library's 1 s on a busy machine: the test then failed for no fault of the app.
require('@testing-library/react-native').configure({ asyncUtilTimeout: 5000 });
