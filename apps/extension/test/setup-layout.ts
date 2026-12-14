// AUTHORED-BY Claude Fable 5.2
import { beforeEach } from 'vitest';
import { resetLayout } from './fixtures/layout';

// jsdom has no layout engine. Unit tests run the form-fill visibility rule against the
// fake in ./fixtures/layout; production code keeps the browser's layout as its default.
beforeEach(resetLayout);
