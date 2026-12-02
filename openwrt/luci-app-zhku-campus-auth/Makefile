include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-zhku-campus-auth
PKG_VERSION:=1.0.0
PKG_RELEASE:=5
PKG_LICENSE:=MIT

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-zhku-campus-auth
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  PKGARCH:=all
  TITLE:=ZHKU Baiyun campus network authentication
  DEPENDS:=+luci-base +rpcd +curl +jsonfilter +flock
endef

define Package/luci-app-zhku-campus-auth/conffiles
/etc/config/zhku-campus-auth
endef

define Package/luci-app-zhku-campus-auth/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	chmod 0600 /etc/config/zhku-campus-auth
	rm -f /tmp/luci-indexcache.*
	/etc/init.d/rpcd reload
}
endef

define Build/Compile
endef

define Package/luci-app-zhku-campus-auth/install
	$(CP) ./files/* $(1)/
	chmod -R go-w $(1)/
	chmod 0600 $(1)/etc/config/zhku-campus-auth
endef

$(eval $(call BuildPackage,luci-app-zhku-campus-auth))
