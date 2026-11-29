package app.bansayo.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ConnectionTest {
    @Test
    fun validAddressesProduceUnambiguousUrls() {
        val ipv4 = requireNotNull(Connection.validated("192.168.1.10", 7700, "token"))
        assertEquals("http://192.168.1.10:7700/api/v1/", ipv4.base)
        assertEquals("ws://192.168.1.10:7700/api/v1/", ipv4.wsBase)
        val ipv6 = requireNotNull(Connection.validated("::1", 7700, ""))
        assertEquals("http://[::1]:7700/api/v1/", ipv6.base)
    }

    @Test
    fun malformedEndpointsAndHeaderValuesAreRejected() {
        for (host in listOf("", "http://example.com", "example.com/path", "example.com@other.com", "example.com?x=1")) {
            assertNull(host, Connection.validated(host, 7700, "token"))
        }
        assertNull(Connection.validated("localhost", 0, "token"))
        assertNull(Connection.validated("localhost", 65536, "token"))
        assertNull(Connection.validated("localhost", 7700, "token\r\nInjected"))
    }
}
