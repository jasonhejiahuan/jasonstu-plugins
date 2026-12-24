// Local, opt-in macOS credential helper. Never put secrets in argv or diagnostics.
#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#import <unistd.h>

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc != 3) return 2;
        NSString *account = @(argv[2]);
        if (account.length != 32 || [account rangeOfCharacterFromSet:
            [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"].invertedSet].location != NSNotFound) return 2;
        // Also disable interaction for the macOS file-based login keychain.
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        if (SecKeychainSetUserInteractionAllowed(false) != errSecSuccess) return 3;
#pragma clang diagnostic pop
        LAContext *context = [LAContext new];
        context.interactionNotAllowed = YES;
        NSMutableDictionary *query = [@{
            (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
            (__bridge id)kSecAttrService: @"cc.jasonstu.metaso-search-neo.private.v1",
            (__bridge id)kSecAttrAccount: account,
            (__bridge id)kSecUseAuthenticationContext: context
        } mutableCopy];
        if (!strcmp(argv[1], "add")) {
            NSData *secret = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
            if (secret.length < 19 || secret.length > 256) return 2;
            query[(__bridge id)kSecValueData] = secret;
            return SecItemAdd((__bridge CFDictionaryRef)query, NULL) == errSecSuccess ? 0 : 4;
        }
        if (!strcmp(argv[1], "delete"))
            return SecItemDelete((__bridge CFDictionaryRef)query) == errSecSuccess ? 0 : 5;
        if (strcmp(argv[1], "get") || isatty(STDOUT_FILENO)) return 2;
        query[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef value = NULL;
        if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &value) != errSecSuccess) return 6;
        NSData *data = CFBridgingRelease(value);
        if (![data isKindOfClass:NSData.class]) return 7;
        [[NSFileHandle fileHandleWithStandardOutput] writeData:data];
        return 0;
    }
}
