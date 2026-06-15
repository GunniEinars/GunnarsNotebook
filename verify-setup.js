// Setup verification script
const fs = require('fs');
const path = require('path');

console.log('\n🔍 Verkis PM - Setup Verification\n');

const checks = [
  {
    name: 'Package.json',
    path: './package.json',
    type: 'file'
  },
  {
    name: 'Source directory',
    path: './src',
    type: 'dir'
  },
  {
    name: 'Main process',
    path: './src/main/main.ts',
    type: 'file'
  },
  {
    name: 'Renderer process',
    path: './src/renderer/App.tsx',
    type: 'file'
  },
  {
    name: 'Database schema',
    path: './src/main/database/schema/index.ts',
    type: 'file'
  },
  {
    name: 'IPC handlers',
    path: './src/main/ipc/index.ts',
    type: 'file'
  },
  {
    name: 'Shared types',
    path: './src/shared/types/index.ts',
    type: 'file'
  },
  {
    name: 'Tailwind config',
    path: './tailwind.config.js',
    type: 'file'
  },
  {
    name: 'TypeScript config',
    path: './tsconfig.json',
    type: 'file'
  },
  {
    name: 'Vite config',
    path: './vite.config.ts',
    type: 'file'
  },
  {
    name: 'Node modules',
    path: './node_modules',
    type: 'dir'
  }
];

let passed = 0;
let failed = 0;

checks.forEach(check => {
  const exists = fs.existsSync(check.path);
  const icon = exists ? '✅' : '❌';
  console.log(`${icon} ${check.name}`);

  if (exists) {
    passed++;
  } else {
    failed++;
  }
});

console.log(`\n📊 Results: ${passed}/${checks.length} checks passed\n`);

if (failed === 0) {
  console.log('🎉 All checks passed! You\'re ready to run:');
  console.log('   npm run dev\n');
} else if (failed === 1 && !fs.existsSync('./node_modules')) {
  console.log('⚠️  Node modules not found. Run:');
  console.log('   npm install\n');
} else {
  console.log('❌ Some files are missing. Check the error messages above.\n');
}

// Check if dependencies are installed
if (fs.existsSync('./node_modules')) {
  try {
    const packageJson = JSON.parse(fs.readFileSync('./package.json', 'utf8'));
    const deps = Object.keys(packageJson.dependencies || {}).length;
    const devDeps = Object.keys(packageJson.devDependencies || {}).length;
    console.log(`📦 Dependencies: ${deps} production, ${devDeps} development\n`);
  } catch (e) {
    console.log('⚠️  Could not read package.json\n');
  }
}

// Display next steps
console.log('📚 Documentation:');
console.log('   • START_HERE.md      - Quick start guide');
console.log('   • PROJECT_SUMMARY.md - Complete overview');
console.log('   • QUICK_REFERENCE.md - Commands & patterns');
console.log('   • ARCHITECTURE.md    - System architecture\n');
