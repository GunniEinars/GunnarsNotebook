
import { checkDirectTool } from './src/renderer/lib/smartRouter';

const testCases = [
  "Create a meeting about project review tomorrow at 10:00",
  "Schedule a call for today at 14:30 named Budget Planning",
  "Add an appointment for tomorrow from 09:00 to 11:00 about Design Sync",
  "Set up a meeting tomorrow about Team Lunch",
  "Create a meeting for tomorrow",
  "Schedule a call about recruitment",
  "List my events for today",
  "What meetings do I have tomorrow?",
  "Show my schedule for this week"
];

console.log("--- Testing Direct Tool Routing ---");
testCases.forEach(input => {
  console.log(`\nInput: "${input}"`);
  const match = checkDirectTool(input);
  if (match) {
    console.log(`Match Found: ${match.name}`);
    console.log(`Arguments: ${JSON.stringify(match.args, null, 2)}`);
    console.log(`Response: ${match.response}`);
  } else {
    console.log("No Direct Match Found (Falling back to AI classification)");
  }
});
