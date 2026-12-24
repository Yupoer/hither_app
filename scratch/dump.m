#import <UIKit/UIKit.h>
static void walk(UIView *v, int depth, NSMutableString *out) {
  CALayer *l = v.layer; CATransform3D t = l.transform;
  [out appendFormat:@"%*s%@ [%@] f=(%.1f,%.1f %.1fx%.1f) o=%.2f%@%@%@%@\n", depth, "", NSStringFromClass(v.class), v.accessibilityIdentifier ?: @"",
    v.center.x - v.bounds.size.width * l.anchorPoint.x, v.center.y - v.bounds.size.height * l.anchorPoint.y, v.bounds.size.width, v.bounds.size.height, l.opacity,
    v.hidden ? @" HIDDEN" : @"", v.clipsToBounds ? @" clip" : @"",
    CGPointEqualToPoint(v.bounds.origin, CGPointZero) ? @"" : [NSString stringWithFormat:@" bo=(%.1f,%.1f)", v.bounds.origin.x, v.bounds.origin.y],
    CATransform3DIsIdentity(t) ? @"" : [NSString stringWithFormat:@" T(s=%.2f tx=%.1f ty=%.1f)", t.m11, t.m41, t.m42]];
  for (UIView *s in v.subviews) walk(s, depth + 1, out);
}
static void hits(UIWindow *w, NSMutableString *out) {
  for (int y = 70; y < w.bounds.size.height; y += 20) for (int k = 0; k < 4; k++) {
    CGFloat x = w.bounds.size.width * (0.12 + 0.253 * k); NSString *id = @"";
    UIView *h = [w hitTest:CGPointMake(x, y) withEvent:nil];
    for (UIView *v = h; v; v = v.superview) if (v.accessibilityIdentifier.length) { id = v.accessibilityIdentifier; break; }
    [out appendFormat:@"HIT %d,%d %@\n", k, y, id];
  }
}
__attribute__((constructor)) static void start(void) {
  double every = atof(getenv("DUMP_EVERY") ?: "2"); NSString *dir = @(getenv("DUMP_TO") ?: "/tmp"); __block int n = 0;
  static dispatch_source_t timer; timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
  dispatch_source_set_timer(timer, dispatch_time(DISPATCH_TIME_NOW, (int64_t)(every * NSEC_PER_SEC)), (uint64_t)(every * NSEC_PER_SEC), 0);
  dispatch_source_set_event_handler(timer, ^{
    NSMutableString *out = [NSMutableString new];
    for (UIScene *s in UIApplication.sharedApplication.connectedScenes)
      if ([s isKindOfClass:UIWindowScene.class]) for (UIWindow *w in ((UIWindowScene *)s).windows) { walk(w, 0, out); if (w.isKeyWindow) hits(w, out); }
    [out writeToFile:[dir stringByAppendingFormat:@"/d%02d.txt", ++n] atomically:YES encoding:NSUTF8StringEncoding error:nil];
  });
  dispatch_resume(timer);
}
