package app.bansayo.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ConnectionTest {
    @Test
    fun validAddressesProduceUnambiguousUrls() {
        val ipv4 = requireNotNull(Connection.validated("192.168.1.10", 7700, "0123456789abcdef"))
        assertEquals("https://192.168.1.10:7700/api/v1/", ipv4.base)
        assertEquals("wss://192.168.1.10:7700/api/v1/", ipv4.wsBase)
        val ipv6 = requireNotNull(Connection.validated("::1", 7700, "0123456789abcdef"))
        assertEquals("https://[::1]:7700/api/v1/", ipv6.base)
    }

    @Test
    fun malformedEndpointsAndHeaderValuesAreRejected() {
        for (host in listOf("", "http://example.com", "example.com/path", "example.com@other.com", "example.com?x=1")) {
            assertNull(host, Connection.validated(host, 7700, "0123456789abcdef"))
        }
        assertNull(Connection.validated("localhost", 443, ""))
        assertNull(Connection.validated("localhost", 443, "short"))
        assertNull(Connection.validated("localhost", 0, "0123456789abcdef"))
        assertNull(Connection.validated("localhost", 65536, "0123456789abcdef"))
        assertNull(Connection.validated("localhost", 7700, "token\r\nInjected"))
    }
}
