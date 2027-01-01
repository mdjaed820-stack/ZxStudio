import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EN_TO_BN_DICT,
  formatPlanLabelForLocale,
  formatRelativeDateForLocale,
  interpolateTemplate,
  toBanglaDigits,
  translateDynamicProductText,
} from './banglaTranslator';

test('EN_TO_BN_DICT covers core storefront navigation and hero keys with Bangla text', () => {
  assert.ok(EN_TO_BN_DICT['nav.catalog'].includes('ক্যাটালগ'));
  assert.ok(EN_TO_BN_DICT['catalog.heroTitle'].includes('কোডিং'));
  assert.ok(EN_TO_BN_DICT['catalog.orderBtn'].includes('অর্ডার'));
  assert.ok(EN_TO_BN_DICT['order.paymentMethod'].includes('পেমেন্ট'));
});

test('interpolateTemplate replaces dynamic placeholders cleanly', () => {
  const out = interpolateTemplate(EN_TO_BN_DICT['catalog.trustFreeLink'], {
    root: 'jahid.host',
  });
  assert.equal(out, 'ফ্রি *.jahid.host লিংক');
});

test('translateDynamicProductText translates auto descriptions and feature phrases to Bangla', () => {
  const autoDesc =
    'TopUp Buzz is a complete ready-to-launch online storefront and management platform. It launches instantly on your brand.';
  const bnDesc = translateDynamicProductText(autoDesc, 'bn');
  assert.ok(bnDesc.startsWith('TopUp Buzz একটি সম্পূর্ণ রেডি-টু-লঞ্চ'));
  assert.equal(translateDynamicProductText(autoDesc, 'en'), autoDesc);

  assert.equal(
    translateDynamicProductText('bKash / Nagad / Rocket Ready', 'bn'),
    'বিকাশ / নগদ / রকেট পেমেন্ট রেডি'
  );
  assert.equal(
    translateDynamicProductText('Telegram Bot with Instant Checkout', 'bn'),
    'টেলিগ্রাম বট with তাৎক্ষণিক চেকআউট'
  );
});

test('formatPlanLabelForLocale and formatRelativeDateForLocale return localized strings', () => {
  assert.equal(formatPlanLabelForLocale('dedicated', 'bn'), 'ডেডিকেটেড প্ল্যান');
  assert.equal(formatPlanLabelForLocale('shared_medium', 'bn'), 'স্ট্যান্ডার্ড প্ল্যান');
  assert.equal(formatPlanLabelForLocale('shared_light', 'bn'), 'স্টার্টার প্ল্যান');
  assert.equal(formatPlanLabelForLocale('dedicated', 'en'), 'Dedicated Plan');

  assert.equal(toBanglaDigits('24h'), '২৪h');
  const twoHoursAgo = new Date(Date.now() - 2 * 3600000).toISOString();
  assert.equal(formatRelativeDateForLocale(twoHoursAgo, 'bn'), '২ ঘণ্টা আগে');
  assert.equal(formatRelativeDateForLocale(twoHoursAgo, 'en'), '2h ago');
});

test('EN_TO_BN_DICT covers docs, dashboard, support, releases, and status keys', () => {
  assert.ok(EN_TO_BN_DICT['docs.badge'].includes('প্রবেশাধিকার'));
  assert.ok(EN_TO_BN_DICT['dash.title'].includes('আমার'));
  assert.ok(EN_TO_BN_DICT['support.telegramTitle'].includes('টেলিগ্রাম'));
  assert.ok(EN_TO_BN_DICT['releases.allPackages'].includes('সব'));
  assert.ok(EN_TO_BN_DICT['releases.noFeedConfigured'].includes('রিলিজ ফিড'));
  assert.ok(EN_TO_BN_DICT['status.live'].includes('লাইভ'));
  assert.ok(EN_TO_BN_DICT['acct.active'].includes('সক্রিয়'));
  assert.ok(EN_TO_BN_DICT['order.freeInstantTitle'].includes('ফ্রি'));
  assert.ok(EN_TO_BN_DICT['order.manualSendPrefix'].includes('সেন্ড-মানি'));
});

test('translateDynamicProductText translates buildAutoProductDetails audience and inclusion lines', () => {
  assert.equal(
    translateDynamicProductText('Game top-up & diamond shop owners', 'bn'),
    'গেম টপ-আপ ও ডায়মন্ড শপের মালিক'
  );
  assert.equal(
    translateDynamicProductText('Ready-to-use website or bot — hosted and managed for you', 'bn'),
    'ব্যবহারের জন্য প্রস্তুত ওয়েবসাইট বা বট — হোস্টিং ও পরিচালনা সম্পূর্ণ আমাদের দায়িত্বে'
  );
  assert.equal(
    translateDynamicProductText('Free instant *.jahid.host web link (no extra domain cost)', 'bn'),
    'ফ্রি ইনস্ট্যান্ট *.jahid.host ওয়েব লিংক (বাড়তি ডোমেইন খরচ নেই)'
  );
  assert.equal(
    translateDynamicProductText('Automatic updates & zero server maintenance', 'bn'),
    'স্বয়ংক্রিয় আপডেট ও কোনো সার্ভার রক্ষণাবেক্ষণের ঝামেলা নেই'
  );
});


