// Limit browser tests and Chromium background services to loopback.
module.exports = {
  channel:'chrome',headless:true,
  args:['--disable-background-networking','--disable-breakpad',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'],
  proxy:{server:'http://127.0.0.1:1',bypass:'127.0.0.1,localhost'}
};
