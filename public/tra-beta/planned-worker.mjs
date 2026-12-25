import {plannedPasses} from './planned.mjs';

onmessage = ({data: {schedule, route, type, currentIndex}}) => {
 for (const passes of plannedPasses(schedule, route, type, currentIndex)) postMessage({passes});
 postMessage({done: true});
};
